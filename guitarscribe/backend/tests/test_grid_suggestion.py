import json
import random
from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest

from app.api import app, get_job_service
from app.models.jobs import AnalysisJob, JobStatus
from app.models.score import AnalysisSummary, SongInfo, SongScore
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
