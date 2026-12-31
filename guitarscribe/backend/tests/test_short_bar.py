"""PBI-18b: a bar with fewer beats, left where the bar lines were moved from one bar on."""
from xml.etree import ElementTree

import pytest

from app.exporters.musicxml import export_musicxml
from app.models.analysis import BeatInfo, ChordEvent
from app.models.score import SongInfo, SongScore
from app.services.audition_playback import audition_manifest
from app.services.downbeat_rhythm import downbeat_events
from app.services.studio_sync import derive_studio_bars, project_studio_score

# Bar 2 has two beats: 0-2 s, 2-3 s, 3-5 s, 5-7 s.
PLACES = [(1, 1), (1, 2), (1, 3), (1, 4), (2, 1), (2, 2), *((m, b) for m in (3, 4) for b in (1, 2, 3, 4))]


def short_bar_score():
    return SongScore(song=SongInfo(duration_seconds=7), analysis={'bpm': 120, 'time_signature': '4/4'},
        beats=[BeatInfo(time=i * .5, beat=b, measure=m) for i, (m, b) in enumerate(PLACES)],
        chords=[ChordEvent(id='c', symbol='C', start=0, end=7)])


def test_strums_once_a_bar_follow_the_bar_lines_on_both_sides_of_a_short_bar():
    assert [e.start for e in downbeat_events(short_bar_score())] == [0, 2, 3, 5]


@pytest.mark.parametrize('pulse,starts', [('bar', [0, 2, 3, 5]), ('two', [0, 1, 2, 3, 4, 5, 6])])
def test_audition_follows_a_short_bar(pulse, starts):
    events = audition_manifest(short_bar_score(), 'root', pulse).events
    assert [e.start for e in events if e.track == 'guitar'] == starts


@pytest.mark.parametrize('beat,measure', [(4, 1), (1, 1), (1, 3), (2, 2)])
def test_a_beat_or_bar_out_of_order_is_still_refused(beat, measure):
    score = short_bar_score()
    score.beats[2] = score.beats[2].model_copy(update=dict(beat=beat, measure=measure))
    with pytest.raises(ValueError, match='consistently numbered'):
        downbeat_events(score)


def test_musicxml_writes_a_short_bar_with_its_own_meter_and_the_same_tempo():
    measures = ElementTree.fromstring(export_musicxml(short_bar_score())).findall('.//measure')
    assert [m.findtext('attributes/time/beats') for m in measures] == ['4', '2', '4', None]
    assert [sum(int(n.findtext('duration')) for n in m.findall('note')) for m in measures] == [1920, 960, 1920, 1920]
    assert {round(float(s.attrib['tempo'])) for s in measures[1].findall('sound')} == {120}


def test_studio_bars_keep_the_beats_of_a_short_bar():
    score = short_bar_score()
    projected = project_studio_score(score, 'job', derive_studio_bars(score), {'segments': [], 'version': 1})
    assert [(b.time, b.beat, b.measure) for b in projected.beats] == [(b.time, b.beat, b.measure) for b in score.beats]
