import json
import random
from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest

from app.api import app, get_job_service
from app.models.jobs import AnalysisJob, JobStatus
from app.models.score import AnalysisSummary, ChordEvent, SongInfo, SongScore
from app.services.grid_suggestion import suggest_for_job, suggest_grid
from app.services.jobs import JobStore


def observed(bpm=202.0, meter=6, first=.306, seconds=300, seed=1, shift_after=None, drift=0.0):
    """Beats as the tracker reports them: 20 ms steps, some jitter, a few beats and bar starts missing."""
    rng, beat = random.Random(seed), 60 / bpm
    beats, downbeats, t, k = [], [], first, 0
    while t < seconds:
        seen = round((t + rng.gauss(0, .006)) / .02) * .02
        if rng.random() > .02:
            beats.append(round(seen, 3))
            offset = meter // 2 if shift_after and t > shift_after else 0
            if k % meter == offset and rng.random() > .03: downbeats.append(round(seen, 3))
        t += beat * (1 + drift * k / 1000); k += 1
    return beats, downbeats


@pytest.mark.parametrize('bpm,meter', [(202, 6), (73.5, 4), (126.74, 4), (96, 3), (141, 2)])
def test_a_steady_song_gets_its_tempo_meter_and_first_beat(bpm, meter):
    beats, downbeats = observed(bpm, meter)
    found = suggest_grid(beats, downbeats, 300)
    assert found['beats_per_bar'] == meter and found['first_beat'] == 'likely'
    bar, true_bar = 60 / found['bpm'] * meter, 60 / bpm * meter
    assert 0 <= found['anchor'] < bar
    # What matters is that the last bar lines still land on the music.
    last = int(290 / true_bar)
    expected = .306 + last * true_bar
    assert abs((expected - found['anchor'] + bar / 2) % bar - bar / 2) < .03
    assert found['beats_on_grid'] / found['beats_total'] > .9
    assert found['downbeats_on_grid'] / found['downbeats_total'] > .9


def test_a_sure_tempo_with_an_uncertain_first_beat_says_so():
    found = suggest_grid(*observed(122, 4, shift_after=150), 300)
    assert found['beats_per_bar'] == 4 and abs(found['bpm'] - 122) < .05
    assert found['first_beat'] == 'unsure'


@pytest.mark.parametrize('drift', [.05, -.05])
def test_a_song_whose_speed_wanders_gets_no_suggestion(drift):
    assert suggest_grid(*observed(90, 4, drift=drift), 300) is None


def moved(times, start, end, by):
    """The same beats, with one stretch played earlier or later."""
    return sorted(round(t + by, 3) if start <= t < end else t for t in times)


def test_beats_heard_between_two_beats_do_not_make_a_steady_song_unsteady():
    # The tracker counts double time for a while, then sits on the off-beat for a while.
    beats, downbeats = observed(94, 4)
    half = 30 / 94
    beats = sorted(beats + [round(t + half, 3) for t in beats if t < 50])
    beats = moved(beats, 210, 240, half)
    found = suggest_grid(beats, downbeats, 300)
    assert found['beats_per_bar'] == 4 and abs(found['bpm'] - 94) < .05
    assert found['beats_on_grid'] / found['beats_total'] < .9
    assert (found['beats_on_grid'] + found['beats_between']) / found['beats_total'] > .95
    # Double time still marks every beat; off-beats leave the beats themselves unheard.
    (start, end), = found['off_ranges']
    assert abs(start - 210) < 2 and abs(end - 240) < 2


def test_a_part_where_half_the_beats_miss_is_named_too():
    beats, downbeats = observed(94, 4)
    third = 20 / 94
    loose = [round(t + third * (i % 2), 3) if 60 <= t < 90 else t for i, t in enumerate(beats)]
    (start, end), = suggest_grid(loose, downbeats, 300)['off_ranges']
    assert abs(start - 60) < 2 and abs(end - 90) < 2


@pytest.mark.parametrize('by', [.12, -.12])
def test_a_stretch_that_keeps_time_somewhere_else_means_the_song_moved(by):
    # Most of the song fits, so only looking at each part can tell.
    beats, downbeats = observed(74, 4)
    assert suggest_grid(beats, downbeats, 300) is not None
    assert suggest_grid(moved(beats, 120, 165, by), downbeats, 300) is None


def test_a_song_that_sways_slowly_gets_no_suggestion():
    from math import pi, sin
    beats, downbeats = observed(90, 4)
    sway = lambda times: [round(t + .09 * sin(2 * pi * t / 150), 3) for t in times]
    assert suggest_grid(sway(beats), sway(downbeats), 300) is None


def test_a_free_intro_is_named_instead_of_hiding_the_grid():
    rng = random.Random(5)
    beats, downbeats = observed(126.74, 4)
    intro = sorted({round(rng.uniform(.3, 30), 2) for _ in range(60)})
    found = suggest_grid(intro + [t for t in beats if t > 30.2], [t for t in downbeats if t > 30.2], 300)
    assert found['beats_per_bar'] == 4 and abs(found['bpm'] - 126.74) < .05
    (start, end), = found['off_ranges']
    assert start == 0 and 25 <= end <= 35


def test_a_song_that_fits_throughout_names_no_part():
    found = suggest_grid(*observed(), 300)
    assert found['off_ranges'] == [] and found['beats_between'] <= 5


def test_random_taps_get_no_suggestion():
    rng = random.Random(3)
    beats = sorted({round(rng.uniform(0, 300), 2) for _ in range(600)})
    assert suggest_grid(beats, beats[::4], 300) is None


@pytest.mark.parametrize('beats,downbeats', [
    ([], []), (None, None), ([1, 2, 3], [1]), ('abc', 'a'), ([.5 * i for i in range(100)], []),
    ([.5 * i for i in range(100)][::-1], [0, 2, 4, 6, 8, 10, 12, 14, 16]),
    ([float('nan')] * 100, [float('nan')] * 20), ([True] * 100, [True] * 20), ([1.0] * 100, [1.0] * 20)])
def test_unusable_evidence_gets_no_suggestion(beats, downbeats):
    assert suggest_grid(beats, downbeats, 60) is None


def test_a_few_bars_are_too_little_to_call_a_whole_song_steady():
    beats, downbeats = observed(120, 4, seconds=12)
    assert suggest_grid(beats, downbeats, 200) is None


def make_job():
    now = datetime.now(timezone.utc).isoformat()
    return AnalysisJob(id='slow-rock', status=JobStatus.COMPLETED, created_at=now, updated_at=now, score=SongScore(
        song=SongInfo(duration_seconds=300, source_start_seconds=0),
        analysis=AnalysisSummary(timing_status='unmetered', bpm=0, time_signature='')))


def test_the_analysed_chord_times_come_along_even_without_a_suggestion(tmp_path):
    job = make_job()
    job.score.chords = [ChordEvent(id='a', symbol='C', start=.31, end=2.08), ChordEvent(id='b', symbol='G', start=2.08, end=3.9)]
    times = {'a': [.31, 2.08], 'b': [2.08, 3.9]}
    assert suggest_for_job(job, tmp_path)['chord_times'] == times
    job.score.analysis = AnalysisSummary()
    assert suggest_for_job(job, tmp_path)['chord_times'] == times


def write_evidence(directory):
    beats, downbeats = observed()
    path = directory / 'timing-rejection.json'
    path.write_text(json.dumps(dict(beats=beats, downbeats=downbeats)))
    return path


def test_old_jobs_use_the_evidence_already_saved(tmp_path):
    job = make_job(); before = job.model_dump_json()
    assert suggest_for_job(job, tmp_path)['reason'] == 'evidence_unavailable'
    (tmp_path / 'timing-rejection.json').write_text('{broken')
    assert suggest_for_job(job, tmp_path)['reason'] == 'evidence_unreadable'
    (tmp_path / 'timing-rejection.json').write_text('[]')
    assert suggest_for_job(job, tmp_path)['reason'] == 'evidence_unreadable'
    write_evidence(tmp_path)
    result = suggest_for_job(job, tmp_path)
    assert result['reason'] == 'steady_grid' and result['suggestion']['beats_per_bar'] == 6
    assert result['job_id'] == 'slow-rock' and result['duration_seconds'] == 300
    assert job.model_dump_json() == before
    job.score.analysis = AnalysisSummary()
    result = suggest_for_job(job, tmp_path)
    assert result['reason'] == 'grid_available' and result['suggestion'] is None


@pytest.mark.asyncio
async def test_endpoint_only_reads(tmp_path):
    store = JobStore(tmp_path / 'jobs'); job = make_job(); store.save(job)
    directory = store.job_dir(job.id); directory.mkdir(); evidence = write_evidence(directory)
    before = store.database_path.read_bytes(), evidence.read_bytes(), sorted(p.name for p in directory.iterdir())
    original = app.dependency_overrides.copy()
    app.dependency_overrides[get_job_service] = lambda: SimpleNamespace(get=store.load, store=store)
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            response = await client.get('/api/v1/jobs/slow-rock/grid-suggestion')
            assert response.status_code == 200 and response.json()['suggestion']['beats_per_bar'] == 6
            assert (store.database_path.read_bytes(), evidence.read_bytes(), sorted(p.name for p in directory.iterdir())) == before
            assert (await client.get('/api/v1/jobs/missing/grid-suggestion')).status_code == 404
            job.status = JobStatus.BEAT_ANALYSIS; store.save(job)
            assert (await client.get('/api/v1/jobs/slow-rock/grid-suggestion')).status_code == 409
    finally:
        app.dependency_overrides.clear(); app.dependency_overrides.update(original)
