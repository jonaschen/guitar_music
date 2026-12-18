"""PBI-09d step 2: chord-practice decisions reach the working score span by span.

PO 2026-12-18: the working score's chords are the one truth. A save in section practice or the studio replaces
only the spans whose decision changed; chords elsewhere (including hand edits on the chord page) stay.
"""
from __future__ import annotations

from typing import Any

from ..models.analysis import ChordEvent
from ..models.score import SongScore
from .revisions import RevisionStore

EPS = 1e-6


def _decided(seg: dict[str, Any]) -> bool:
    return seg.get('status') == 'confirmed'


def changed_segments(prev_doc: dict[str, Any] | None, next_doc: dict[str, Any]) -> list[dict[str, Any]]:
    """Segments of next_doc whose decision differs from prev_doc.

    An adopted segment changed unless prev had the same span with the same chord. An undecided segment changed
    only where prev had an adoption (an undo); re-cutting undecided segments changes nothing in the score."""
    prev = (prev_doc or {}).get('segments', [])
    out = []
    for seg in next_doc['segments']:
        if _decided(seg):
            same = any(_decided(p) and p.get('symbol') == seg.get('symbol') and abs(p['start'] - seg['start']) <= EPS
                       and abs(p['end'] - seg['end']) <= EPS for p in prev)
            if not same:
                out.append(seg)
        elif any(_decided(p) and p['start'] < seg['end'] - EPS and p['end'] > seg['start'] + EPS for p in prev):
            out.append(seg)
    return out


def _cut(chords: list[ChordEvent], start: float, end: float, taken: set[str]) -> list[ChordEvent]:
    kept: list[ChordEvent] = []
    for c in chords:
        if c.end <= start + EPS or c.start >= end - EPS:
            kept.append(c)
            continue
        if c.start < start - EPS:
            kept.append(c.model_copy(update={'end': start}))
        if c.end > end + EPS:
            new_id = _fresh(f'{c.id}-r', taken)
            kept.append(c.model_copy(update={'id': new_id, 'start': end}))
    return kept


def _fresh(base: str, taken: set[str]) -> str:
    candidate, n = base, 1
    while candidate in taken:
        n += 1
        candidate = f'{base}-{n}'
    taken.add(candidate)
    return candidate


def apply_chord_changes(score: SongScore, prev_doc: dict[str, Any] | None, next_doc: dict[str, Any]) -> SongScore | None:
    """The working score with the changed spans replaced by the new decisions; None when nothing changed."""
    changes = changed_segments(prev_doc, next_doc)
    if not changes:
        return None
    chords = list(score.chords)
    taken = {c.id for c in chords}
    written: set[str] = set()
    for seg in changes:
        chords = _cut(chords, seg['start'], seg['end'], taken)
        if _decided(seg):
            if seg.get('symbol') == 'N.C.':
                continue
            new_id = _fresh(seg['id'], taken); written.add(new_id)
            chords.append(ChordEvent(id=new_id, start=seg['start'], end=seg['end'], symbol=seg['symbol'],
                                     detected_symbol=seg.get('original_symbol'), source_symbol=seg['symbol'],
                                     confidence=1.0, origin='user', edited=True, needs_review=False))
        elif seg.get('original_symbol'):
            # Undone adoption: the analysis guess for this span comes back.
            chords.append(ChordEvent(id=_fresh(seg['id'], taken), start=seg['start'], end=seg['end'],
                                     symbol=seg['original_symbol'], detected_symbol=seg['original_symbol'],
                                     source_symbol=seg['original_symbol'], confidence=0.5, origin='model'))
    chords.sort(key=lambda c: c.start)
    # Pieces of one adopted chord cut at old segment edges become one chord again.
    merged: list[ChordEvent] = []
    for c in chords:
        last = merged[-1] if merged else None
        if (last is not None and last.id in written and c.id in written and last.symbol == c.symbol
                and abs(last.end - c.start) <= EPS):
            merged[-1] = last.model_copy(update={'end': c.end})
        else:
            merged.append(c)
    return score.model_copy(update={'chords': merged})


def working_base(revision_store: RevisionStore, job, job_id: str) -> tuple[SongScore, str | None]:
    """The song's working score (same recording) and its revision id; otherwise the analysis named for the song."""
    current = revision_store.current_revision(job_id)
    if current:
        try:
            score = revision_store.load(current)
            if (abs(score.song.duration_seconds - job.score.song.duration_seconds) <= EPS and
                    abs((score.song.source_start_seconds or 0.0) - (job.score.song.source_start_seconds or 0.0)) <= EPS):
                return score, current
        except FileNotFoundError:
            pass
    params = {**(job.score.provenance.parameters or {}), 'analysis_source_job_id': job_id}
    return job.score.model_copy(update={'provenance': job.score.provenance.model_copy(update={'parameters': params})}), None


def sync_working_chords(revision_store: RevisionStore, job, job_id: str, prev_doc: dict[str, Any] | None, next_doc: dict[str, Any]) -> str | None:
    """Write changed chord decisions into the working score as a new version; returns its revision id."""
    base, revision_id = working_base(revision_store, job, job_id)
    nxt = apply_chord_changes(base, prev_doc, next_doc)
    if nxt is None:
        return None
    return revision_store.fork(revision_id, nxt) if revision_id else revision_store.save(nxt)
