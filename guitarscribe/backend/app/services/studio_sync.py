"""Studio-wide atomic synchronization for spectrogram chords, bar boundaries, and sections.

Follows SOLID principles:
- AdjacentBoundaryPlanner (`plan_adjacent_section_bounds`): pure domain planner that couples
  previous/next section boundaries when a section's leading/trailing bar boundary moves.
- StudioBarProjector (`derive_studio_bars`, `validate_studio_bars`, `project_studio_score`):
  pure domain projector mapping full-song bar boundaries and human chord decisions onto
  SongScore beats & chords while keeping original analysis (`jobs.sqlite3`) immutable.
- StudioSyncStore: lazy SQLite persistence (never creates empty DB on read) storing head
  sync pointers and undo snapshots.
- StudioHarmonyTimingSyncService: coordinates all-or-nothing CAS validation and atomic
  updates across SongStructureStore, ChordPracticeStore, RevisionStore, and StudioSyncStore.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sqlite3
import statistics
from typing import Annotated, Any
from uuid import uuid4

from pydantic import Field, field_validator, model_validator

from ..models.analysis import BeatInfo, ChordEvent
from ..models.score import SongScore
from .chord_practice import (
    EPS,
    ChordConflict,
    ChordDocument,
    ChordPracticeStore,
    Symbol,
    has_table,
    initial_document as initial_chord_document,
)
from .revisions import RevisionStore
from .score_chords import apply_chord_changes
from .song_structure import (
    Identifier,
    SongStructureStore,
    StructureConflict,
    StructureDocument,
    StructureModel,
    StructureSource,
)

MIN_BAR_SECONDS = 0.12
MIN_SECTION_SECONDS = 0.20


class StudioSyncConflict(Exception):
    """Raised on CAS version mismatch or protected neighbor confirmed-chord collision."""


class StudioBar(StructureModel):
    number: int = Field(ge=-1, le=10000)
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)

    @model_validator(mode='after')
    def valid_span(self):
        if self.end - self.start < MIN_BAR_SECONDS - EPS:
            raise ValueError(f'小節長度不可短於 {MIN_BAR_SECONDS} 秒。')
        return self


class SectionChordInput(StructureModel):
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    symbol: Symbol | None = None

    @field_validator('symbol')
    @classmethod
    def valid_chord_name(cls, value):
        import re

        if value is not None and value != 'N.C.' and not re.fullmatch(
            r'[A-G][#b]?[a-zA-Z0-9+#b()°ø-]*(?:/[A-G][#b]?)?', value
        ):
            raise ValueError('請輸入有效和弦名稱，例如 C、Am7、G/B 或 N.C.；待聽請留空。')
        return value

    @model_validator(mode='after')
    def valid_range(self):
        if self.end <= self.start + EPS:
            raise ValueError('和弦區段結束時間須大於開始時間。')
        return self


class StudioSyncRequest(StructureModel):
    expected_sync_version: int = Field(ge=0)
    expected_structure_version: int = Field(ge=1)
    expected_chord_version: int = Field(ge=0)
    section_id: Identifier
    new_section_start: float = Field(ge=0, allow_inf_nan=False)
    new_section_end: float = Field(gt=0, allow_inf_nan=False)
    bars: list[StudioBar] = Field(min_length=1, max_length=4000)
    section_chords: list[SectionChordInput] = Field(min_length=1, max_length=2000)
    allow_neighbor_chord_override: bool = False


class StudioSyncUndoRequest(StructureModel):
    expected_sync_version: int = Field(ge=1)
    expected_structure_version: int = Field(ge=1)
    expected_chord_version: int = Field(ge=0)


def derive_studio_bars(score: SongScore) -> list[dict[str, Any]]:
    """Derive contiguous full-song bar boundaries matching frontend readingBars()."""
    duration = float(score.song.duration_seconds)
    starts: dict[int, float] = {}
    for beat in score.beats:
        starts[beat.measure] = min(starts.get(beat.measure, math.inf), float(beat.time))
    ordered = sorted(
        (
            {'number': num, 'start': st}
            for num, st in starts.items()
            if st < duration - EPS
        ),
        key=lambda item: item['start'],
    )
    if not ordered:
        parts = (score.analysis.time_signature or '4/4').split('/')
        beats_per_bar = int(parts[0]) if parts[0].isdigit() and int(parts[0]) > 0 else 4
        unit = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() and int(parts[1]) > 0 else 4
        bpm = max(20.0, float(score.analysis.bpm or 120.0))
        bar_sec = 60.0 / bpm * beats_per_bar * 4.0 / unit
        cursor = 0.0
        idx = 1
        while cursor < duration - EPS:
            ordered.append({'number': idx, 'start': round(cursor, 6)})
            cursor += bar_sec
            idx += 1
    elif ordered[0]['start'] > EPS:
        ordered.insert(0, {'number': ordered[0]['number'] - 1, 'start': 0.0})
    else:
        ordered[0]['start'] = 0.0

    raw = [
        {
            'number': bar['number'],
            'start': bar['start'],
            'end': ordered[i + 1]['start'] if i + 1 < len(ordered) else duration,
        }
        for i, bar in enumerate(ordered)
    ]
    if (
        len(raw) >= 2
        and raw[0]['number'] == -1
        and raw[1]['number'] == 0
        and not any(b.time < raw[1]['start'] for b in score.beats)
    ):
        raw = [{**raw[1], 'start': raw[0]['start']}, *raw[2:]]

    merged: list[dict[str, Any]] = []
    for item in raw:
        if merged and item['end'] - item['start'] < MIN_BAR_SECONDS - EPS:
            merged[-1]['end'] = item['end']
        else:
            merged.append(item)
    if merged:
        merged[0]['start'] = 0.0
        merged[-1]['end'] = duration
    return merged


def validate_studio_bars(bars: list[dict[str, Any]], duration: float) -> list[dict[str, Any]]:
    if not bars:
        raise ValueError('全曲小節清單不可為空。')
    validated = [StudioBar.model_validate(b).model_dump(mode='json') for b in bars]
    cursor = 0.0
    seen_numbers: set[int] = set()
    for index, bar in enumerate(validated):
        if abs(bar['start'] - cursor) > 1e-5:
            raise ValueError('小節邊界須由 0 秒起連續銜接且不可重疊或留白。')
        if index > 0 and bar['number'] <= validated[index - 1]['number']:
            raise ValueError('小節編號須依時間嚴格遞增。')
        if bar['number'] in seen_numbers:
            raise ValueError('小節編號不可重複。')
        seen_numbers.add(bar['number'])
        cursor = bar['end']
    if abs(cursor - duration) > 1e-5:
        raise ValueError('小節終點須對齊完整歌曲長度。')
    validated[0]['start'] = 0.0
    validated[-1]['end'] = duration
    for index in range(len(validated) - 1):
        validated[index]['end'] = validated[index + 1]['start']
    return validated


def plan_adjacent_section_bounds(
    structure_doc: dict[str, Any],
    section_id: str,
    new_start: float,
    new_end: float,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Adjust a locked section's start/end and automatically couple adjacent sections."""
    doc = deepcopy(structure_doc)
    sections = doc['sections']
    duration = float(doc['source']['duration'])
    idx = next((i for i, s in enumerate(sections) if s['id'] == section_id), None)
    if idx is None:
        raise StudioSyncConflict('鎖定的段落已合併或移除，請重新選取。')

    old_section = deepcopy(sections[idx])
    if new_end - new_start < MIN_SECTION_SECONDS - EPS:
        raise ValueError(f'調整後的段落長度不可短於 {MIN_SECTION_SECONDS} 秒。')

    if idx == 0:
        if abs(new_start - 0.0) > 1e-5:
            raise ValueError('全曲第一段的起點固定為 0 秒，不可移動。')
        new_start = 0.0
    if idx == len(sections) - 1:
        if abs(new_end - duration) > 1e-5:
            raise ValueError('全曲最後一段的終點固定為歌曲結尾，不可移動。')
        new_end = duration

    start_moved = abs(new_start - old_section['start']) > 1e-6
    end_moved = abs(new_end - old_section['end']) > 1e-6

    if start_moved:
        prev_sec = sections[idx - 1]
        if new_start - prev_sec['start'] < MIN_SECTION_SECONDS - EPS:
            raise ValueError(f'段落交界調整不可將前一段「{prev_sec["display_label"]}」壓縮至短於 {MIN_SECTION_SECONDS} 秒。')
        prev_sec['end'] = new_start
        prev_sec['boundary_review_status'] = 'unreviewed'
        sections[idx]['start'] = new_start
        sections[idx]['boundary_review_status'] = 'unreviewed'

    if end_moved:
        next_sec = sections[idx + 1]
        if next_sec['end'] - new_end < MIN_SECTION_SECONDS - EPS:
            raise ValueError(f'段落交界調整不可將後一段「{next_sec["display_label"]}」壓縮至短於 {MIN_SECTION_SECONDS} 秒。')
        next_sec['start'] = new_end
        next_sec['boundary_review_status'] = 'unreviewed'
        sections[idx]['end'] = new_end
        sections[idx]['boundary_review_status'] = 'unreviewed'

    validated = StructureDocument.model_validate(doc).model_dump(mode='json')
    return validated, old_section


def _symbol_at(segments: list[dict[str, Any]], point: float) -> tuple[str | None, str]:
    for seg in segments:
        if seg['start'] - EPS <= point <= seg['end'] + EPS and seg['start'] < point < seg['end']:
            return seg['symbol'], seg['status']
    for seg in segments:
        if seg['start'] <= point <= seg['end']:
            return seg['symbol'], seg['status']
    return None, 'pending'


def apply_section_chords_with_neighbor_guard(
    chord_doc: dict[str, Any],
    old_section: dict[str, Any],
    new_start: float,
    new_end: float,
    section_chords: list[dict[str, Any]],
    *,
    allow_neighbor_override: bool = False,
) -> dict[str, Any]:
    """Apply section chord choices over [new_start, new_end] while protecting neighbor chords."""
    if not section_chords:
        raise ValueError('段落和弦內容不可為空。')
    ordered_inputs = sorted(section_chords, key=lambda c: c['start'])
    cursor = new_start
    normalized_inputs: list[dict[str, Any]] = []
    for index, item in enumerate(ordered_inputs):
        st = new_start if index == 0 and abs(item['start'] - new_start) <= 1e-5 else item['start']
        en = new_end if index == len(ordered_inputs) - 1 and abs(item['end'] - new_end) <= 1e-5 else item['end']
        if abs(st - cursor) > 1e-5 or en <= st + EPS:
            raise ValueError('段落內的和弦區段必須連續覆蓋整個鎖定段落且不重疊。')
        normalized_inputs.append({'start': st, 'end': en, 'symbol': item['symbol']})
        cursor = en
    if abs(cursor - new_end) > 1e-5:
        raise ValueError('段落內的和弦區段須完整覆蓋調整後的段落範圍。')

    old_segments = chord_doc['segments']
    old_start, old_end = float(old_section['start']), float(old_section['end'])

    # Guard against silently overwriting confirmed chords in an expanded neighbor region:
    expanded_zones: list[tuple[float, float]] = []
    if new_start < old_start - 1e-6:
        expanded_zones.append((new_start, old_start))
    if new_end > old_end + 1e-6:
        expanded_zones.append((old_end, new_end))

    if expanded_zones and not allow_neighbor_override:
        for z_start, z_end in expanded_zones:
            for seg in old_segments:
                ov_start = max(z_start, seg['start'])
                ov_end = min(z_end, seg['end'])
                if ov_end - ov_start > 1e-5 and seg['status'] == 'confirmed':
                    mid = (ov_start + ov_end) / 2.0
                    incoming = next(
                        (inp['symbol'] for inp in normalized_inputs if inp['start'] <= mid <= inp['end']),
                        None,
                    )
                    if incoming != seg['symbol']:
                        raise StudioSyncConflict(
                            '交界移動涵蓋相鄰段落已確認的和弦，請先確認是否一併更新鄰段交界和弦。'
                        )

    # Slice underlying segments so original_symbol provenance is preserved everywhere:
    cut_points = {0.0, float(chord_doc['source']['duration']), new_start, new_end}
    for seg in old_segments:
        cut_points.add(float(seg['start']))
        cut_points.add(float(seg['end']))
    for inp in normalized_inputs:
        cut_points.add(float(inp['start']))
        cut_points.add(float(inp['end']))

    sorted_cuts = sorted(cut_points)
    dedup_cuts: list[float] = []
    for pt in sorted_cuts:
        if not dedup_cuts or pt - dedup_cuts[-1] > 1e-7:
            dedup_cuts.append(pt)
    dedup_cuts[0] = 0.0
    dedup_cuts[-1] = float(chord_doc['source']['duration'])

    atomic_pieces: list[dict[str, Any]] = []
    for a, b in zip(dedup_cuts, dedup_cuts[1:]):
        if b - a <= 1e-7:
            continue
        mid = (a + b) / 2.0
        base = next((s for s in old_segments if s['start'] - EPS <= mid <= s['end'] + EPS and s['start'] <= mid <= s['end']), old_segments[-1])
        if new_start - 1e-7 <= a and b <= new_end + 1e-7 and new_start <= mid <= new_end:
            chosen = next(inp for inp in normalized_inputs if inp['start'] - 1e-6 <= mid <= inp['end'] + 1e-6)
            sym = chosen['symbol']
            status = 'pending' if sym is None else 'confirmed'
        else:
            sym = base['symbol']
            status = base['status']
        piece = {
            'start': a,
            'end': b,
            'original_symbol': base['original_symbol'],
            'symbol': sym,
            'status': status,
        }
        if (
            atomic_pieces
            and atomic_pieces[-1]['original_symbol'] == piece['original_symbol']
            and atomic_pieces[-1]['symbol'] == piece['symbol']
            and atomic_pieces[-1]['status'] == piece['status']
        ):
            atomic_pieces[-1]['end'] = b
        else:
            atomic_pieces.append(piece)

    rebuilt_segments = [
        {
            'id': f'chord-sync-{i}-{uuid4().hex[:8]}',
            **piece,
        }
        for i, piece in enumerate(atomic_pieces)
    ]
    next_doc = {
        'schema_version': 1,
        'source': deepcopy(chord_doc['source']),
        'segments': rebuilt_segments,
    }
    return ChordDocument.model_validate(next_doc).model_dump(mode='json')


def project_studio_score(
    base_score: SongScore,
    job_id: str,
    bars: list[dict[str, Any]],
    chord_doc: dict[str, Any],
) -> SongScore:
    """Project studio bar boundaries and human chord choices onto a SongScore revision."""
    ts = base_score.analysis.time_signature or '4/4'
    parts = ts.split('/')
    beats_per_bar = int(parts[0]) if parts[0].isdigit() and int(parts[0]) > 0 else 4
    if not ts or base_score.analysis.timing_status == 'unmetered':
        ts = f'{beats_per_bar}/4'

    old_bars_by_num = {
        b['number']: b for b in derive_studio_bars(base_score)
    }
    old_beats_by_measure: dict[int, list[BeatInfo]] = {}
    for beat in base_score.beats:
        old_beats_by_measure.setdefault(beat.measure, []).append(beat)

    projected_beats: list[BeatInfo] = []
    for index, bar in enumerate(bars):
        num = int(bar['number'])
        start = float(bar['start'])
        end = float(bar['end'])
        span = end - start
        old_bar = old_bars_by_num.get(num)
        old_pulses = sorted(old_beats_by_measure.get(num, []), key=lambda b: b.beat)
        if (
            old_bar
            # A bar inside the song may have fewer beats (PBI-18b); the last one may only be cut off.
            and (len(old_pulses) == beats_per_bar or 0 < len(old_pulses) < beats_per_bar and index + 1 < len(bars)
                 and old_bar['end'] - old_pulses[-1].time < 1.5 * base_score.analysis.beat_seconds)
            and all(p.beat == idx + 1 for idx, p in enumerate(old_pulses))
            and old_bar['end'] - old_bar['start'] > MIN_BAR_SECONDS - EPS
            and abs(old_pulses[0].time - old_bar['start']) <= 1e-4
        ):
            old_span = old_bar['end'] - old_bar['start']
            for pulse in old_pulses:
                frac = 0.0 if pulse.beat == 1 else (pulse.time - old_bar['start']) / old_span
                frac = max(0.0, min(0.98, frac))
                projected_beats.append(
                    BeatInfo(
                        time=round(start + frac * span, 6),
                        beat=pulse.beat,
                        measure=num,
                        confidence=pulse.confidence,
                    )
                )
        else:
            for b_idx in range(beats_per_bar):
                projected_beats.append(
                    BeatInfo(
                        time=round(start + (b_idx / beats_per_bar) * span, 6),
                        beat=b_idx + 1,
                        measure=num,
                        confidence=1.0,
                    )
                )

    for i in range(1, len(projected_beats)):
        if projected_beats[i].time - projected_beats[i - 1].time < 0.02 - 1e-9:
            raise ValueError('調整後的小節過短導致拍點過密（小於 20 ms），請拉寬小節邊界。')

    intervals = [
        projected_beats[i].time - projected_beats[i - 1].time
        for i in range(1, len(projected_beats))
        if projected_beats[i].time > projected_beats[i - 1].time
    ]
    bpm = base_score.analysis.bpm or 120.0
    if intervals:
        median_dt = statistics.median(intervals)
        if median_dt > 0:
            # Saved tempo counts quarter notes; one beat is an eighth note in 6/8.
            bpm = round(max(20.0, min(300.0, 60.0 / median_dt * 4 / base_score.analysis.beat_unit)), 1)

    projected_chords: list[ChordEvent] = []
    for seg in chord_doc['segments']:
        if seg['status'] == 'confirmed':
            if seg['symbol'] == 'N.C.':
                continue
            if (
                projected_chords
                and projected_chords[-1].origin == 'user'
                and projected_chords[-1].symbol == seg['symbol']
                and abs(projected_chords[-1].end - seg['start']) <= 1e-6
            ):
                projected_chords[-1] = projected_chords[-1].model_copy(update={'end': seg['end']})
            else:
                projected_chords.append(
                    ChordEvent(
                        id=seg['id'],
                        start=seg['start'],
                        end=seg['end'],
                        symbol=seg['symbol'],
                        detected_symbol=seg['original_symbol'],
                        source_symbol=seg['symbol'],
                        shape_symbol=None,
                        confidence=1.0,
                        origin='user',
                        edited=True,
                        needs_review=False,
                    )
                )
        elif seg['original_symbol']:
            projected_chords.append(
                ChordEvent(
                    id=seg['id'],
                    start=seg['start'],
                    end=seg['end'],
                    symbol=seg['original_symbol'],
                    detected_symbol=seg['original_symbol'],
                    source_symbol=seg['original_symbol'],
                    shape_symbol=None,
                    confidence=0.5,
                    origin='model',
                    edited=False,
                    needs_review=True,
                )
            )

    next_analysis = base_score.analysis.model_copy(
        update={
            'timing_status': 'metered',
            'time_signature': ts,
            'bpm': bpm,
        }
    )
    next_params = {
        **base_score.provenance.parameters,
        'analysis_source_job_id': job_id,
        'timing_origin': 'user',
        'studio_harmony_timing_sync': True,
    }
    next_prov = base_score.provenance.model_copy(
        update={
            'tempo_map_version': 'studio-bar-sync-v1',
            'parameters': next_params,
        }
    )
    return base_score.model_copy(
        update={
            'analysis': next_analysis,
            'beats': projected_beats,
            'chords': projected_chords,
            'provenance': next_prov,
        }
    )


class StudioSyncStore:
    """Lazy SQLite store for studio sync head state and atomic undo history."""

    def __init__(self, path: Path):
        self.path = Path(path)

    def read(self, job_id: str) -> dict[str, Any] | None:
        if not self.path.is_file():
            return None
        with sqlite3.connect(self.path.resolve().as_uri() + '?mode=ro', uri=True) as db:
            if not has_table(db, 'studio_sync_state'):
                return None
            row = db.execute(
                'SELECT sync_version, revision_id, structure_version, chord_version, bars_json, source_json, updated_at '
                'FROM studio_sync_state WHERE job_id = ?',
                (job_id,),
            ).fetchone()
        if row is None:
            return None
        return {
            'job_id': job_id,
            'sync_version': row[0],
            'revision_id': row[1],
            'structure_version': row[2],
            'chord_version': row[3],
            'bars': json.loads(row[4]),
            'source': json.loads(row[5]),
            'updated_at': row[6],
        }

    def has_undo(self, job_id: str) -> bool:
        if not self.path.is_file():
            return False
        with sqlite3.connect(self.path.resolve().as_uri() + '?mode=ro', uri=True) as db:
            if not has_table(db, 'studio_sync_history'):
                return False
            row = db.execute(
                'SELECT 1 FROM studio_sync_history WHERE job_id = ? LIMIT 1',
                (job_id,),
            ).fetchone()
        return row is not None

    def _ensure_schema(self, db: sqlite3.Connection) -> None:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS studio_sync_state (
                job_id TEXT PRIMARY KEY,
                sync_version INTEGER NOT NULL,
                revision_id TEXT NOT NULL,
                structure_version INTEGER NOT NULL,
                chord_version INTEGER NOT NULL,
                bars_json TEXT NOT NULL,
                source_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS studio_sync_history (
                job_id TEXT NOT NULL,
                sync_version INTEGER NOT NULL,
                prev_structure_doc TEXT NOT NULL,
                prev_structure_version INTEGER NOT NULL,
                prev_chord_doc TEXT,
                prev_chord_version INTEGER NOT NULL,
                prev_bars_json TEXT NOT NULL,
                prev_revision_id TEXT,
                prev_score_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (job_id, sync_version)
            );
            """
        )

    def record_commit(
        self,
        job_id: str,
        *,
        expected_sync_version: int,
        revision_id: str,
        structure_version: int,
        chord_version: int,
        bars: list[dict[str, Any]],
        source: dict[str, Any],
        history_entry: dict[str, Any],
    ) -> int:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        now = datetime.now(timezone.utc).isoformat()
        next_version = expected_sync_version + 1
        with sqlite3.connect(self.path) as db:
            db.execute('BEGIN IMMEDIATE')
            self._ensure_schema(db)
            row = db.execute(
                'SELECT sync_version FROM studio_sync_state WHERE job_id = ?',
                (job_id,),
            ).fetchone()
            current_ver = row[0] if row else 0
            if current_ver != expected_sync_version:
                raise StudioSyncConflict('其他分頁已更新工作室同步版本，請重新載入後再套用。')
            db.execute(
                'INSERT INTO studio_sync_history VALUES (?,?,?,?,?,?,?,?,?,?)',
                (
                    job_id,
                    next_version,
                    json.dumps(history_entry['prev_structure_doc'], ensure_ascii=False),
                    history_entry['prev_structure_version'],
                    json.dumps(history_entry['prev_chord_doc'], ensure_ascii=False)
                    if history_entry['prev_chord_doc'] is not None
                    else None,
                    history_entry['prev_chord_version'],
                    json.dumps(history_entry['prev_bars'], ensure_ascii=False),
                    history_entry['prev_revision_id'],
                    history_entry['prev_score_json'],
                    now,
                ),
            )
            db.execute(
                'INSERT INTO studio_sync_state VALUES (?,?,?,?,?,?,?,?) '
                'ON CONFLICT(job_id) DO UPDATE SET '
                'sync_version=excluded.sync_version, revision_id=excluded.revision_id, '
                'structure_version=excluded.structure_version, chord_version=excluded.chord_version, '
                'bars_json=excluded.bars_json, source_json=excluded.source_json, updated_at=excluded.updated_at',
                (
                    job_id,
                    next_version,
                    revision_id,
                    structure_version,
                    chord_version,
                    json.dumps(bars, ensure_ascii=False),
                    json.dumps(source, ensure_ascii=False),
                    now,
                ),
            )
        return next_version

    def pop_undo_and_advance(
        self,
        job_id: str,
        *,
        expected_sync_version: int,
        apply_restoration,
    ) -> dict[str, Any]:
        if not self.path.is_file():
            raise StudioSyncConflict('目前沒有可復原的工作室同步紀錄。')
        now = datetime.now(timezone.utc).isoformat()
        with sqlite3.connect(self.path) as db:
            db.execute('BEGIN IMMEDIATE')
            self._ensure_schema(db)
            state_row = db.execute(
                'SELECT sync_version, source_json FROM studio_sync_state WHERE job_id = ?',
                (job_id,),
            ).fetchone()
            if state_row is None or state_row[0] != expected_sync_version:
                raise StudioSyncConflict('工作室同步版本已變動，請重新載入。')
            hist_row = db.execute(
                'SELECT sync_version, prev_structure_doc, prev_structure_version, '
                'prev_chord_doc, prev_chord_version, prev_bars_json, prev_revision_id, prev_score_json '
                'FROM studio_sync_history WHERE job_id = ? ORDER BY sync_version DESC LIMIT 1',
                (job_id,),
            ).fetchone()
            if hist_row is None:
                raise StudioSyncConflict('目前沒有可復原的工作室同步紀錄。')
            entry = {
                'hist_version': hist_row[0],
                'prev_structure_doc': json.loads(hist_row[1]),
                'prev_structure_version': hist_row[2],
                'prev_chord_doc': json.loads(hist_row[3]) if hist_row[3] is not None else None,
                'prev_chord_version': hist_row[4],
                'prev_bars': json.loads(hist_row[5]),
                'prev_revision_id': hist_row[6],
                'prev_score_json': hist_row[7],
                'source': json.loads(state_row[1]),
            }
            restored = apply_restoration(entry)
            next_sync_version = expected_sync_version + 1
            db.execute(
                'DELETE FROM studio_sync_history WHERE job_id = ? AND sync_version = ?',
                (job_id, entry['hist_version']),
            )
            db.execute(
                'UPDATE studio_sync_state SET sync_version=?, revision_id=?, structure_version=?, '
                'chord_version=?, bars_json=?, updated_at=? WHERE job_id=?',
                (
                    next_sync_version,
                    restored['revision_id'],
                    restored['structure_version'],
                    restored['chord_version'],
                    json.dumps(restored['bars'], ensure_ascii=False),
                    now,
                    job_id,
                ),
            )
            return {**restored, 'sync_version': next_sync_version}


def _write_synced_chords(
    chord_store: ChordPracticeStore,
    job_id: str,
    expected_version: int,
    initial_doc: dict[str, Any],
    next_doc: dict[str, Any],
    structure_doc: dict[str, Any],
    target_section: dict[str, Any],
) -> dict[str, Any]:
    validated_next = ChordDocument.model_validate(next_doc)
    chord_store.path.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat()
    with sqlite3.connect(chord_store.path) as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute(
            'CREATE TABLE IF NOT EXISTS chord_practice ('
            'job_id TEXT PRIMARY KEY, document TEXT NOT NULL, version INTEGER NOT NULL, updated_at TEXT NOT NULL)'
        )
        db.execute(
            'CREATE TABLE IF NOT EXISTS chord_practice_history ('
            'job_id TEXT NOT NULL, version INTEGER NOT NULL, document TEXT NOT NULL, updated_at TEXT NOT NULL, '
            'PRIMARY KEY(job_id,version))'
        )
        row = db.execute(
            'SELECT document, version, updated_at FROM chord_practice WHERE job_id=?',
            (job_id,),
        ).fetchone()
        current_ver = row[1] if row else 0
        if current_ver != expected_version:
            raise StudioSyncConflict('其他分頁已更新和弦版本；草稿已保留，請重新載入。')
        before = (
            ChordDocument.model_validate_json(row[0]).model_dump(mode='json')
            if row
            else ChordDocument.model_validate(initial_doc).model_dump(mode='json')
        )
        if row:
            db.execute(
                'INSERT INTO chord_practice_history VALUES (?,?,?,?)',
                (job_id, row[1], row[0], row[2]),
            )
        from .chord_context import record_context

        record_context(db, chord_store, job_id, before, validated_next.model_dump(mode='json'), structure_doc, target_section)
        db.execute(
            'INSERT INTO chord_practice VALUES (?,?,?,?) '
            'ON CONFLICT(job_id) DO UPDATE SET document=excluded.document, version=excluded.version, updated_at=excluded.updated_at',
            (job_id, validated_next.model_dump_json(), expected_version + 1, now),
        )
    return {
        'job_id': job_id,
        'document': validated_next.model_dump(mode='json'),
        'version': expected_version + 1,
        'updated_at': now,
    }


class StudioHarmonyTimingSyncService:
    """Coordinates read/apply/undo across structure, chord-practice, score revisions, and bar state."""

    def __init__(
        self,
        *,
        structure_store: SongStructureStore,
        chord_store: ChordPracticeStore,
        revision_store: RevisionStore,
        sync_store: StudioSyncStore,
    ):
        self.structure_store = structure_store
        self.chord_store = chord_store
        self.revision_store = revision_store
        self.sync_store = sync_store

    def _working_base(self, job, fallback_id: str | None) -> tuple[SongScore, str | None]:
        """PBI-09d: build on the song's working score (one score edited from every view); otherwise on the
        studio's last projection, otherwise on the original analysis."""
        current = self.revision_store.current_revision(job.id)
        for revision_id in (current, fallback_id):
            if not revision_id:
                continue
            try:
                score = self.revision_store.load(revision_id)
            except FileNotFoundError:
                continue
            same = (abs(score.song.duration_seconds - job.score.song.duration_seconds) <= 1e-6
                    and abs((score.song.source_start_seconds or 0.0) - (job.score.song.source_start_seconds or 0.0)) <= 1e-6)
            if same:
                return score, revision_id
        return job.score, None

    def read_state(self, job, source: dict[str, Any]) -> dict[str, Any]:
        job_id = job.id
        source_obj = StructureSource.model_validate(source).model_dump(mode='json')
        struct_snap = self.structure_store.read(job_id)
        chord_snap = self.chord_store.read(job_id)
        chord_doc = chord_snap['document'] or initial_chord_document(job, source_obj)
        sync_snap = self.sync_store.read(job_id)

        working_score = job.score
        revision_id = None
        bars = None
        sync_version = 0

        if sync_snap and sync_snap['source'] == source_obj:
            sync_version = sync_snap['sync_version']
            bars = sync_snap['bars']
        working_score, revision_id = self._working_base(
            job, sync_snap['revision_id'] if sync_snap and sync_snap['source'] == source_obj else None)

        if bars is None:
            bars = derive_studio_bars(working_score)

        structure_matches = bool(
            struct_snap['document'] is None or struct_snap['document']['source'] == source_obj
        )
        chord_matches = bool(chord_doc['source'] == source_obj)

        return {
            'job_id': job_id,
            'source_matches': structure_matches and chord_matches,
            'current_source': source_obj,
            'sync_version': sync_version,
            'can_undo': self.sync_store.has_undo(job_id),
            'revision_id': revision_id,
            'working_score': working_score.model_dump(mode='json') if revision_id else None,
            'bars': bars,
            'structure': struct_snap['document'],
            'structure_version': struct_snap['version'],
            'chord_practice': chord_doc,
            'chord_version': chord_snap['version'],
        }

    def apply_sync(self, job, source: dict[str, Any], request: StudioSyncRequest) -> dict[str, Any]:
        job_id = job.id
        source_obj = StructureSource.model_validate(source).model_dump(mode='json')
        duration = float(source_obj['duration'])

        # 1) Pre-flight CAS checks across all participating stores BEFORE mutating anything:
        sync_snap = self.sync_store.read(job_id)
        current_sync_ver = sync_snap['sync_version'] if sync_snap else 0
        if current_sync_ver != request.expected_sync_version:
            raise StudioSyncConflict('其他分頁已更新工作室同步狀態；草稿已保留，請重新載入。')

        struct_snap = self.structure_store.read(job_id)
        if struct_snap['document'] is None:
            raise StudioSyncConflict('請先在歌曲結構頁套用或建立歌曲結構，再進行段落連動編輯。')
        if struct_snap['version'] != request.expected_structure_version:
            raise StudioSyncConflict('歌曲結構已在其他分頁變動；草稿已保留，請重新載入。')
        if struct_snap['document']['source'] != source_obj:
            raise StudioSyncConflict('歌曲結構與目前錄音來源不符。')

        chord_snap = self.chord_store.read(job_id)
        if chord_snap['version'] != request.expected_chord_version:
            raise StudioSyncConflict('和弦練習稿已在其他分頁變動；草稿已保留，請重新載入。')
        initial_chords = initial_chord_document(job, source_obj)
        had_saved_chords = chord_snap['document'] is not None
        current_chord_doc = chord_snap['document'] if had_saved_chords else deepcopy(initial_chords)
        if current_chord_doc['source'] != source_obj:
            raise StudioSyncConflict('和弦練習稿與目前錄音來源不符。')

        base_score, prev_revision_id = self._working_base(job, sync_snap['revision_id'] if sync_snap else None)
        prev_bars = sync_snap['bars'] if sync_snap else derive_studio_bars(base_score)

        # 2) Pure domain planning & validation (zero I/O mutations if any check fails!):
        validated_bars = validate_studio_bars(
            [b.model_dump(mode='json') for b in request.bars],
            duration,
        )
        next_structure_doc, old_section = plan_adjacent_section_bounds(
            struct_snap['document'],
            request.section_id,
            request.new_section_start,
            request.new_section_end,
        )
        next_chord_doc = apply_section_chords_with_neighbor_guard(
            current_chord_doc,
            old_section,
            request.new_section_start,
            request.new_section_end,
            [c.model_dump(mode='json') for c in request.section_chords],
            allow_neighbor_override=request.allow_neighbor_chord_override,
        )
        projected_score = project_studio_score(base_score, job_id, validated_bars, next_chord_doc)
        # PBI-09d-2: the working score's chords are the one truth; only the changed spans take the new decisions.
        applied = apply_chord_changes(base_score, current_chord_doc, next_chord_doc)
        projected_score = projected_score.model_copy(update={'chords': (applied or base_score).chords})

        # Verify section start/end align with bar boundaries when within song interior:
        bar_edges = {0.0, duration, *(b['start'] for b in validated_bars), *(b['end'] for b in validated_bars)}
        if not any(abs(request.new_section_start - edge) <= 1e-4 for edge in bar_edges):
            raise ValueError('段落起點須對齊小節邊界。')
        if not any(abs(request.new_section_end - edge) <= 1e-4 for edge in bar_edges):
            raise ValueError('段落終點須對齊小節邊界。')

        # 3) Coordinated commit across stores:
        updated_section = next(s for s in next_structure_doc['sections'] if s['id'] == request.section_id)
        next_structure_ver = struct_snap['version']
        if next_structure_doc != struct_snap['document']:
            try:
                saved_struct = self.structure_store.save(
                    job_id, next_structure_doc, request.expected_structure_version
                )
            except StructureConflict as exc:
                raise StudioSyncConflict(str(exc)) from exc
            next_structure_ver = saved_struct['version']

        saved_chords = _write_synced_chords(
            self.chord_store,
            job_id,
            request.expected_chord_version,
            initial_chords,
            next_chord_doc,
            next_structure_doc,
            updated_section,
        )
        next_chord_ver = saved_chords['version']

        if prev_revision_id:
            next_revision_id = self.revision_store.fork(prev_revision_id, projected_score)
        else:
            next_revision_id = self.revision_store.save(projected_score)

        next_sync_ver = self.sync_store.record_commit(
            job_id,
            expected_sync_version=request.expected_sync_version,
            revision_id=next_revision_id,
            structure_version=next_structure_ver,
            chord_version=next_chord_ver,
            bars=validated_bars,
            source=source_obj,
            history_entry={
                'prev_structure_doc': struct_snap['document'],
                'prev_structure_version': struct_snap['version'],
                'prev_chord_doc': chord_snap['document'],
                'prev_chord_version': chord_snap['version'],
                'prev_bars': prev_bars,
                'prev_revision_id': prev_revision_id,
                'prev_score_json': base_score.model_dump_json(),
            },
        )

        return {
            'job_id': job_id,
            'source_matches': True,
            'current_source': source_obj,
            'sync_version': next_sync_ver,
            'can_undo': True,
            'revision_id': next_revision_id,
            'working_score': projected_score.model_dump(mode='json'),
            'bars': validated_bars,
            'structure': next_structure_doc,
            'structure_version': next_structure_ver,
            'chord_practice': saved_chords['document'],
            'chord_version': next_chord_ver,
        }

    def undo_sync(self, job, source: dict[str, Any], request: StudioSyncUndoRequest) -> dict[str, Any]:
        job_id = job.id
        source_obj = StructureSource.model_validate(source).model_dump(mode='json')
        struct_snap = self.structure_store.read(job_id)
        chord_snap = self.chord_store.read(job_id)
        if struct_snap['version'] != request.expected_structure_version:
            raise StudioSyncConflict('歌曲結構已另行修改，無法直接復原上一次工作室同步。')
        if chord_snap['version'] != request.expected_chord_version:
            raise StudioSyncConflict('和弦練習稿已另行修改，無法直接復原上一次工作室同步。')

        initial_chords = initial_chord_document(job, source_obj)

        def restore_stores(entry: dict[str, Any]) -> dict[str, Any]:
            if entry['source'] != source_obj:
                raise StudioSyncConflict('錄音來源已變動，無法復原舊版同步狀態。')
            prev_struct = entry['prev_structure_doc']
            next_struct_ver = struct_snap['version']
            if prev_struct != struct_snap['document']:
                saved_st = self.structure_store.save(job_id, prev_struct, struct_snap['version'])
                next_struct_ver = saved_st['version']

            restored_chord_doc = entry['prev_chord_doc'] or deepcopy(initial_chords)
            saved_ch = _write_synced_chords(
                self.chord_store,
                job_id,
                chord_snap['version'],
                initial_chords,
                restored_chord_doc,
                prev_struct,
                prev_struct['sections'][0],
            )
            restored_score = SongScore.model_validate_json(entry['prev_score_json'])
            current_state = self.sync_store.read(job_id)
            if current_state and current_state.get('revision_id'):
                next_rev_id = self.revision_store.fork(current_state['revision_id'], restored_score)
            else:
                next_rev_id = self.revision_store.save(restored_score)

            return {
                'structure': prev_struct,
                'structure_version': next_struct_ver,
                'chord_practice': saved_ch['document'],
                'chord_version': saved_ch['version'],
                'bars': entry['prev_bars'],
                'revision_id': next_rev_id,
                'working_score': restored_score.model_dump(mode='json'),
            }

        restored = self.sync_store.pop_undo_and_advance(
            job_id,
            expected_sync_version=request.expected_sync_version,
            apply_restoration=restore_stores,
        )
        return {
            'job_id': job_id,
            'source_matches': True,
            'current_source': source_obj,
            'sync_version': restored['sync_version'],
            'can_undo': self.sync_store.has_undo(job_id),
            'revision_id': restored['revision_id'],
            'working_score': restored['working_score'],
            'bars': restored['bars'],
            'structure': restored['structure'],
            'structure_version': restored['structure_version'],
            'chord_practice': restored['chord_practice'],
            'chord_version': restored['chord_version'],
        }
