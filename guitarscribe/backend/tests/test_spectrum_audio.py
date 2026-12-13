"""PBI-OPT-04: whole-song low-frequency spectrum stream.

The derived stream exists only to feed the low-frequency display. It must stay
outside the backed-up work tree, never replace original playback audio, follow
the exact source file it was derived from, and never leave a partial file.
"""
import os
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf
from httpx import ASGITransport, AsyncClient

from app.api import app, get_job_service
from app.models.jobs import JobStatus
from app.models.score import SongScore
from app.root_practice_api import get_root_practice_store, get_spectrum_audio_cache
from app.services.root_practice import RootPracticeStore
from app.services.spectrum_audio import (
    SPECTRUM_AUDIO_RATE,
    SpectrumAudioCache,
    SpectrumSourceChanged,
    spectrum_cache_root,
)


def stereo_source(path, seconds=2.0, rate=44100, hz=110.0, antiphase=False):
    t = np.arange(int(seconds * rate)) / rate
    tone = 0.4 * np.sin(2 * np.pi * hz * t)
    sf.write(path, np.stack([tone, -tone if antiphase else tone], axis=1), rate, subtype='PCM_16')
    old = path.stat().st_mtime_ns - 1_000_000_000
    os.utime(path, ns=(old, old))  # mature file: not still being written
    return path


def dominant_hz(path):
    data, rate = sf.read(path, dtype='float64')
    data = data if data.ndim == 1 else data[:, 0]
    spectrum = np.abs(np.fft.rfft(data * np.hanning(len(data))))
    return np.fft.rfftfreq(len(data), 1 / rate)[int(np.argmax(spectrum))]


def test_derives_stereo_11025_pcm16_with_same_duration_and_bass_content(tmp_path):
    source = stereo_source(tmp_path / 'input.wav')
    derived = SpectrumAudioCache(tmp_path / 'cache').derive(source)
    info = sf.info(derived)
    assert (info.samplerate, info.channels, info.subtype) == (SPECTRUM_AUDIO_RATE, 2, 'PCM_16')
    assert abs(info.duration - 2.0) < 0.01
    assert abs(dominant_hz(derived) - 110.0) < 1.0
    assert derived.stat().st_size * 3.9 < source.stat().st_size
    assert derived.parent == tmp_path / 'cache'


def test_antiphase_stereo_bass_is_not_cancelled_by_downmixing(tmp_path):
    # The display averages per-channel power; a mono sum would erase this bass.
    derived = SpectrumAudioCache(tmp_path / 'cache').derive(stereo_source(tmp_path / 'input.wav', antiphase=True))
    data, _ = sf.read(derived, dtype='float64')
    assert data.shape[1] == 2
    assert np.sqrt(np.mean(data[:, 0] ** 2)) > 0.2 and np.sqrt(np.mean(data[:, 1] ** 2)) > 0.2
    assert np.allclose(data[:, 0], -data[:, 1], atol=1e-3)


def test_reuses_cached_file_without_decoding_again(tmp_path):
    source = stereo_source(tmp_path / 'input.wav')
    calls = []

    def decoder(path, rate):
        calls.append(path)
        return np.zeros((2, rate), dtype=np.float32)

    cache = SpectrumAudioCache(tmp_path / 'cache', decoder=decoder)
    first = cache.derive(source)
    assert cache.derive(source) == first
    assert len(calls) == 1


def test_changed_source_gets_a_new_derivation(tmp_path):
    source = stereo_source(tmp_path / 'input.wav', hz=110.0)
    cache = SpectrumAudioCache(tmp_path / 'cache')
    first = cache.derive(source)
    stereo_source(source, hz=220.0)
    second = cache.derive(source)
    assert second != first
    assert abs(dominant_hz(second) - 220.0) < 1.0


def test_decoder_failure_leaves_no_partial_or_temporary_file(tmp_path):
    source = stereo_source(tmp_path / 'input.wav')

    def broken(path, rate):
        raise RuntimeError('decoder crashed')

    cache = SpectrumAudioCache(tmp_path / 'cache', decoder=broken)
    with pytest.raises(RuntimeError):
        cache.derive(source)
    assert list((tmp_path / 'cache').iterdir()) == []


def test_source_rewritten_during_decoding_is_rejected_and_not_cached(tmp_path):
    source = stereo_source(tmp_path / 'input.wav')

    def racing(path, rate):
        stereo_source(source, hz=330.0)
        return np.zeros((2, rate), dtype=np.float32)

    cache = SpectrumAudioCache(tmp_path / 'cache', decoder=racing)
    with pytest.raises(SpectrumSourceChanged):
        cache.derive(source)
    assert list((tmp_path / 'cache').iterdir()) == []


def test_cache_keeps_only_the_most_recent_entries(tmp_path):
    cache = SpectrumAudioCache(tmp_path / 'cache', max_entries=2,
                               decoder=lambda path, rate: np.zeros((2, rate), dtype=np.float32))
    derived = []
    for name in 'abc':
        derived.append(cache.derive(stereo_source(tmp_path / f'{name}.wav', seconds=0.5)))
    assert not derived[0].exists()
    assert derived[1].exists() and derived[2].exists()


def test_cache_root_is_never_inside_the_backed_up_work_tree(tmp_path):
    work = tmp_path / 'work'
    assert spectrum_cache_root(work, str(tmp_path / 'derived')) == tmp_path / 'derived'
    with pytest.raises(ValueError):
        spectrum_cache_root(work, str(work / 'cache'))
    with pytest.raises(ValueError):
        spectrum_cache_root(work, str(work))
    default = spectrum_cache_root(work, None)
    assert work.resolve() not in default.resolve().parents and default.resolve() != work.resolve()


def completed_job():
    score = SongScore.model_validate({'song': {'duration_seconds': 2},
                                      'chords': [{'id': 'c', 'start': 0, 'end': 2, 'symbol': 'C'}]})
    return SimpleNamespace(id='song', score=score, status=JobStatus.COMPLETED,
                           skip_seconds=0, analysis_seconds=None)


@pytest.mark.asyncio
async def test_api_serves_range_capable_spectrum_stream_and_keeps_original_audio(tmp_path):
    job_dir = tmp_path / 'work' / 'jobs' / 'song'
    job_dir.mkdir(parents=True)
    stereo_source(job_dir / 'input.wav')
    before = sorted(p.name for p in job_dir.iterdir())
    source = completed_job()
    missing = False

    def get(job_id):
        if missing or job_id != 'song':
            raise FileNotFoundError()
        return source

    service = SimpleNamespace(get=get, store=SimpleNamespace(job_dir=lambda _: job_dir))
    cache = SpectrumAudioCache(tmp_path / 'derived')
    app.dependency_overrides[get_job_service] = lambda: service
    app.dependency_overrides[get_root_practice_store] = lambda: RootPracticeStore(tmp_path / 'roots.sqlite3')
    app.dependency_overrides[get_spectrum_audio_cache] = lambda: cache
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
            base = '/api/v1/jobs/song/root-practice'
            fingerprint = (await c.get(base)).json()['document']['source']['fingerprint']
            response = await c.get(base + '/audio/spectrum', params={'fingerprint': fingerprint})
            assert response.status_code == 200
            assert response.headers['content-type'] == 'audio/wav'
            assert response.content == (next((tmp_path / 'derived').glob('*.wav'))).read_bytes()
            partial = await c.get(base + '/audio/spectrum', params={'fingerprint': fingerprint},
                                  headers={'Range': 'bytes=0-43'})
            assert partial.status_code == 206 and len(partial.content) == 44
            assert (await c.get(base + '/audio/spectrum', params={'fingerprint': '0' * 64})).status_code == 409
            original = await c.get(base + '/audio', params={'fingerprint': fingerprint})
            assert original.content == (job_dir / 'input.wav').read_bytes()
            missing = True
            assert (await c.get(base + '/audio/spectrum', params={'fingerprint': fingerprint})).status_code == 404
        assert sorted(p.name for p in job_dir.iterdir()) == before
    finally:
        for dependency in (get_job_service, get_root_practice_store, get_spectrum_audio_cache):
            app.dependency_overrides.pop(dependency, None)
