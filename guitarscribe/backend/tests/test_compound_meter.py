"""PBI-15a: in 6/8 one saved beat is an eighth note, while the saved tempo counts quarter notes."""
import xml.etree.ElementTree as ET

import pytest

from app.exporters.midi import compile_playback_manifest
from app.exporters.musicxml import DIVISIONS, export_musicxml
from app.models.analysis import BeatInfo, ChordEvent, RhythmSuggestion
from app.models.score import AnalysisSummary, SongInfo, SongScore
from app.services.studio_sync import derive_studio_bars, project_studio_score

EIGHTH = .3


def slow_rock(bars=4):
    beats = [BeatInfo(time=round(k * EIGHTH, 6), beat=k % 6 + 1, measure=k // 6 + 1, confidence=1) for k in range(bars * 6)]
    return SongScore(song=SongInfo(duration_seconds=bars * 6 * EIGHTH),
                     analysis=AnalysisSummary(bpm=100, time_signature='6/8', timing_status='metered'), beats=beats,
                     chords=[ChordEvent(id='a', start=0, end=.9, symbol='F#'), ChordEvent(id='b', start=.9, end=bars * 1.8, symbol='B')])


def test_musicxml_writes_six_eighths_and_places_a_half_bar_chord_in_the_middle():
    root = ET.fromstring(export_musicxml(slow_rock()))
    assert (root.findtext('.//time/beats'), root.findtext('.//time/beat-type')) == ('6', '8')
    assert len(root.findall('.//measure')) == 4
    first = [e for e in root.find('.//measure') if e.tag in ('harmony', 'note')]
    assert [e.tag for e in first] == ['harmony', 'note', 'harmony', 'note']
    assert [int(e.findtext('duration')) for e in first if e.tag == 'note'] == [DIVISIONS * 3 // 2] * 2


def test_studio_projection_keeps_the_quarter_note_tempo():
    score = slow_rock()
    bars = derive_studio_bars(score)
    assert [bar['start'] for bar in bars] == pytest.approx([0, 1.8, 3.6, 5.4])
    document = {'segments': [{'status': 'confirmed', 'symbol': 'F#', 'original_symbol': None, 'start': 0, 'end': 7.2, 'id': 'x'}]}
    projected = project_studio_score(score, 'job', [{'number': b['number'], 'start': b['start'], 'end': b['end']} for b in bars], document)
    assert projected.analysis.time_signature == '6/8' and projected.analysis.bpm == pytest.approx(100)


def test_strums_after_the_last_saved_beat_keep_the_same_pace():
    score = slow_rock(bars=2)
    score.rhythm = RhythmSuggestion(subdivision=4, pattern_id='pulse', display=['D'], confidence=1, label='')
    score.song.duration_seconds = 7.2
    score.chords = [ChordEvent(id='a', start=0, end=7.2, symbol='F#')]
    starts = sorted({round(e.start, 3) for e in compile_playback_manifest(score).events if e.track == 'guitar'})
    assert starts == pytest.approx([round(k * EIGHTH, 3) for k in range(24)])
