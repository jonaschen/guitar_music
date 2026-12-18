"""TDD specification for PBI-06 Slice 6A: Studio-wide chord & bar boundary atomic sync."""
from copy import deepcopy
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

from app.api import app, get_job_service, get_revision_store
from app.chord_practice_api import get_chord_practice_store, get_chord_structure_path
from app.models.jobs import JobStatus
from app.models.score import SongScore
from app.services.chord_practice import ChordPracticeStore, initial_document
from app.services.revisions import RevisionStore
from app.services.song_structure import SongStructureStore, source_for_job
from app.song_structure_api import get_song_structure_store
from app.studio_sync_api import get_studio_sync_store


@pytest.fixture
def studio_env(tmp_path):
    audio_dir = tmp_path / 'jobs' / 'song'
    audio_dir.mkdir(parents=True)
    (audio_dir / 'analysis-source.wav').write_bytes(b'RIFF-test-studio-audio-payload')

    score = SongScore.model_validate(
        {
            'song': {
                'title': '測試練習曲',
                'duration_seconds': 12.0,
                'source_start_seconds': 0.0,
            },
            'analysis': {
                'timing_status': 'metered',
                'key': 'C',
                'mode': 'major',
                'bpm': 120.0,
                'time_signature': '4/4',
            },
            'beats': [
                # 6 bars of 2.0s each (4 beats per bar, 0.5s per beat): [0,2], [2,4], [4,6], [6,8], [8,10], [10,12]
                *[
                    {
                        'time': round(bar * 2.0 + beat * 0.5, 4),
                        'beat': beat + 1,
                        'measure': bar + 1,
                        'confidence': 0.9,
                    }
                    for bar in range(6)
                    for beat in range(4)
                ]
            ],
            'chords': [
                {'id': 'orig-1', 'start': 0.0, 'end': 4.0, 'symbol': 'C'},
                {'id': 'orig-2', 'start': 4.0, 'end': 8.0, 'symbol': 'Am'},
                {'id': 'orig-3', 'start': 8.0, 'end': 12.0, 'symbol': 'G'},
            ],
        }
    )
    original_score_json = score.model_dump_json()
    job = SimpleNamespace(
        id='song',
        score=score,
        status=JobStatus.COMPLETED,
        skip_seconds=0.0,
        analysis_seconds=12.0,
    )
    source = source_for_job(job, audio_dir).model_dump(mode='json')

    structure_store = SongStructureStore(tmp_path / 'song-structure.sqlite3')
    structure_doc = {
        'schema_version': 1,
        'source': source,
        'candidate_sha256': None,
        'sections': [
            {'id': 'intro', 'start': 0.0, 'end': 4.0, 'label': 'intro', 'display_label': '前奏'},
            {'id': 'verse', 'start': 4.0, 'end': 8.0, 'label': 'verse', 'display_label': '主歌'},
            {'id': 'chorus', 'start': 8.0, 'end': 12.0, 'label': 'chorus', 'display_label': '副歌'},
        ],
    }
    structure_store.save('song', structure_doc, 0)

    chord_store = ChordPracticeStore(tmp_path / 'chord-practice.sqlite3')
    revision_store = RevisionStore(tmp_path / 'revisions')

    from app.services.studio_sync import StudioSyncStore

    sync_store = StudioSyncStore(tmp_path / 'studio-sync.sqlite3')

    fake_job_service = SimpleNamespace(
        get=lambda job_id: job if job_id == 'song' else (_ for _ in ()).throw(FileNotFoundError(job_id)),
        store=SimpleNamespace(job_dir=lambda job_id: audio_dir),
    )

    app.dependency_overrides[get_job_service] = lambda: fake_job_service
    app.dependency_overrides[get_song_structure_store] = lambda: structure_store
    app.dependency_overrides[get_chord_structure_path] = lambda: structure_store.path
    app.dependency_overrides[get_chord_practice_store] = lambda: chord_store
    app.dependency_overrides[get_revision_store] = lambda: revision_store
    app.dependency_overrides[get_studio_sync_store] = lambda: sync_store

    try:
        yield SimpleNamespace(
            job=job,
            original_score_json=original_score_json,
            source=source,
            structure_store=structure_store,
            chord_store=chord_store,
            revision_store=revision_store,
            sync_store=sync_store,
        )
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_studio_state_exposes_initial_bars_structure_and_working_chords(studio_env):
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
        res = await c.get('/api/v1/jobs/song/studio-state')
        assert res.status_code == 200
        data = res.json()
        assert data['job_id'] == 'song'
        assert data['sync_version'] == 0
        assert data['structure_version'] == 1
        assert data['chord_version'] == 0
        assert [(b['number'], b['start'], b['end']) for b in data['bars']] == [
            (1, 0.0, 2.0),
            (2, 2.0, 4.0),
            (3, 4.0, 6.0),
            (4, 6.0, 8.0),
            (5, 8.0, 10.0),
            (6, 10.0, 12.0),
        ]


@pytest.mark.asyncio
async def test_studio_sync_couples_adjacent_sections_updates_bars_and_projects_score_across_studio(studio_env):
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
        initial = (await c.get('/api/v1/jobs/song/studio-state')).json()

        # User locks 'verse' (originally 4.0..8.0, Bars 3 & 4) and:
        # 1) Moves Bar 3 start (verse start!) from 4.0 -> 3.8s (couples intro.end -> 3.8s!)
        # 2) Moves Bar 3/4 internal split from 6.0 -> 6.1s
        # 3) Moves Bar 4 end (verse end!) from 8.0 -> 8.3s (couples chorus.start -> 8.3s!)
        # 4) Sets Bar 3 chord to Fmaj7 and Bar 4 chord to G7!
        new_bars = [
            {'number': 1, 'start': 0.0, 'end': 2.0},
            {'number': 2, 'start': 2.0, 'end': 3.8},
            {'number': 3, 'start': 3.8, 'end': 6.1},
            {'number': 4, 'start': 6.1, 'end': 8.3},
            {'number': 5, 'start': 8.3, 'end': 10.0},
            {'number': 6, 'start': 10.0, 'end': 12.0},
        ]
        payload = {
            'expected_sync_version': initial['sync_version'],
            'expected_structure_version': initial['structure_version'],
            'expected_chord_version': initial['chord_version'],
            'section_id': 'verse',
            'new_section_start': 3.8,
            'new_section_end': 8.3,
            'bars': new_bars,
            'section_chords': [
                {'start': 3.8, 'end': 6.1, 'symbol': 'Fmaj7'},
                {'start': 6.1, 'end': 8.3, 'symbol': 'G7'},
            ],
        }
        res = await c.post('/api/v1/jobs/song/studio-sync', json=payload)
        assert res.status_code == 200, res.text
        synced = res.json()

        # 1) Adjacent sections coupled automatically & continuously:
        sections = synced['structure']['sections']
        assert [(s['id'], s['start'], s['end']) for s in sections] == [
            ('intro', 0.0, 3.8),
            ('verse', 3.8, 8.3),
            ('chorus', 8.3, 12.0),
        ]
        assert synced['structure_version'] == 2
        assert synced['chord_version'] == 1
        assert synced['sync_version'] == 1
        assert synced['revision_id']

        # 2) Chord-practice store reflects confirmed Fmaj7 & G7 while preserving original_symbol splits:
        chord_snapshot = (await c.get('/api/v1/jobs/song/chord-practice')).json()
        confirmed = [
            (seg['start'], seg['end'], seg['symbol'], seg['original_symbol'])
            for seg in chord_snapshot['document']['segments']
            if seg['status'] == 'confirmed'
        ]
        assert confirmed == [
            (3.8, 4.0, 'Fmaj7', 'C'),
            (4.0, 6.1, 'Fmaj7', 'Am'),
            (6.1, 8.0, 'G7', 'Am'),
            (8.0, 8.3, 'G7', 'G'),
        ]

        # 3) Main studio score revision coalesces user chords cleanly across old AI splits & updates downbeats:
        rev_score = (await c.get(f"/revisions/{synced['revision_id']}")).json()
        downbeats = [(b['measure'], b['time']) for b in rev_score['beats'] if b['beat'] == 1]
        assert downbeats == [(1, 0.0), (2, 2.0), (3, 3.8), (4, 6.1), (5, 8.3), (6, 10.0)]
        user_chords = [
            (ch['start'], ch['end'], ch['symbol'])
            for ch in rev_score['chords']
            if ch['origin'] == 'user'
        ]
        assert user_chords == [(3.8, 6.1, 'Fmaj7'), (6.1, 8.3, 'G7')]

        # 4) Original analysis in job.score remains 100% immutable!
        assert studio_env.job.score.model_dump_json() == studio_env.original_score_json

        # 5) Subsequent normal PUT /chord-practice on the shifted section [3.8, 8.3] stays 100% compatible:
        put_res = await c.put(
            '/api/v1/jobs/song/chord-practice',
            json={
                'expected_version': synced['chord_version'],
                'structure_version': synced['structure_version'],
                'section_id': 'verse',
                'document': chord_snapshot['document'],
            },
        )
        assert put_res.status_code == 200


@pytest.mark.asyncio
async def test_studio_sync_rejects_collapsed_bars_or_compressed_neighbor_sections_without_partial_writes(studio_env):
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
        st0 = (await c.get('/api/v1/jobs/song/studio-state')).json()

        # Compressing 'intro' below 0.2s (moving 'verse' start to 0.15s) -> 422:
        bad_neighbor = await c.post(
            '/api/v1/jobs/song/studio-sync',
            json={
                'expected_sync_version': st0['sync_version'],
                'expected_structure_version': st0['structure_version'],
                'expected_chord_version': st0['chord_version'],
                'section_id': 'verse',
                'new_section_start': 0.15,
                'new_section_end': 8.0,
                'bars': [
                    {'number': 1, 'start': 0.0, 'end': 0.15},
                    {'number': 2, 'start': 0.15, 'end': 4.0},
                    {'number': 3, 'start': 4.0, 'end': 6.0},
                    {'number': 4, 'start': 6.0, 'end': 8.0},
                    {'number': 5, 'start': 8.0, 'end': 10.0},
                    {'number': 6, 'start': 10.0, 'end': 12.0},
                ],
                'section_chords': [{'start': 0.15, 'end': 8.0, 'symbol': 'Am'}],
            },
        )
        assert bad_neighbor.status_code == 422
        assert not studio_env.sync_store.path.exists()
        assert not studio_env.chord_store.path.exists()


def test_verify_cloud_fixture_cleans_studio_sync_and_revisions_back_to_exact_baseline(tmp_path, monkeypatch):
    import importlib.util
    import json
    from pathlib import Path
    import sqlite3

    from app.models.jobs import AnalysisJob
    from app.services.jobs import JobStore
    from app.services.root_practice import RootPracticeStore, initial_document as initial_root_doc
    from app.services.studio_sync import StudioSyncStore

    candidates = [
        Path('/infra/on_demand/verify_cloud_fixture.py'),
        Path(__file__).resolve().parents[2] / 'infra/on_demand/verify_cloud_fixture.py',
    ]
    fixture_path = next(p for p in candidates if p.is_file())
    monkeypatch.syspath_prepend(str(fixture_path.parent))
    spec = importlib.util.spec_from_file_location('verify_cloud_fixture', fixture_path)
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)

    root = tmp_path / 'srv'
    work = root / 'work'
    work.mkdir(parents=True)
    monkeypatch.setattr(fixture, 'ROOT', root)
    monkeypatch.setattr(fixture, 'WORK', work)
    monkeypatch.setattr(fixture, 'MARKER', root / 'cloud-verification-fixture.json')

    user_score = SongScore.model_validate({'song': {'title': 'Real user song', 'duration_seconds': 8.0}})
    user_job = AnalysisJob(
        id='real-user-song',
        status=JobStatus.COMPLETED,
        progress=100,
        created_at='2026-01-01T00:00:00+00:00',
        updated_at='2026-01-01T00:00:00+00:00',
        score=user_score,
    )
    JobStore(work / 'jobs').save(user_job)
    RootPracticeStore(work / 'root-practice.sqlite3').save('real-user-song', initial_root_doc(user_job), 0)
    SongStructureStore(work / 'song-structure.sqlite3')
    rev_store = RevisionStore(work / 'revisions')
    rev_store.save(user_score, revision_id='user-rev-1')

    fixture.seed()
    seeded_id = json.loads(fixture.MARKER.read_text())['job_id']

    sync_store = StudioSyncStore(work / 'studio-sync.sqlite3')
    temp_rev = rev_store.save(
        SongScore.model_validate(
            {
                'song': {'title': 'Cloud persistence verification (temporary)', 'duration_seconds': 12.0},
                'provenance': {'parameters': {'analysis_source_job_id': seeded_id}},
            }
        )
    )
    # Also fork an undo revision without analysis_source_job_id in parameters (matching initial job.score undo):
    rev_store.fork(
        temp_rev,
        SongScore.model_validate(
            {
                'song': {'title': 'Cloud persistence verification (temporary)', 'duration_seconds': 12.0},
            }
        ),
    )
    sync_store.record_commit(
        seeded_id,
        expected_sync_version=0,
        revision_id=temp_rev,
        structure_version=1,
        chord_version=1,
        bars=[{'number': 1, 'start': 0.0, 'end': 12.0}],
        source={'job_id': seeded_id},
        history_entry={
            'prev_structure_doc': {},
            'prev_structure_version': 1,
            'prev_chord_doc': None,
            'prev_chord_version': 0,
            'prev_bars': [],
            'prev_revision_id': None,
            'prev_score_json': '{}',
        },
    )
    fixture.clean()
    assert not (work / 'studio-sync.sqlite3').exists()
    with sqlite3.connect(work / 'revisions/guitarscribe.sqlite3') as db:
        ids = [r[0] for r in db.execute('SELECT id FROM revisions').fetchall()]
    assert ids == ['user-rev-1']


@pytest.mark.asyncio
async def test_studio_sync_protects_neighbor_confirmed_chords_and_rejects_version_conflicts_atomically(studio_env):
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
        st0 = (await c.get('/api/v1/jobs/song/studio-state')).json()

        # First confirm 'Cmaj7' in 'intro' [2.0, 4.0]:
        res1 = await c.post(
            '/api/v1/jobs/song/studio-sync',
            json={
                'expected_sync_version': st0['sync_version'],
                'expected_structure_version': st0['structure_version'],
                'expected_chord_version': st0['chord_version'],
                'section_id': 'intro',
                'new_section_start': 0.0,
                'new_section_end': 4.0,
                'bars': st0['bars'],
                'section_chords': [
                    {'start': 0.0, 'end': 2.0, 'symbol': None},
                    {'start': 2.0, 'end': 4.0, 'symbol': 'Cmaj7'},
                ],
            },
        )
        assert res1.status_code == 200
        st1 = res1.json()

        # Stale version conflict must reject atomically without mutating ANY store:
        conflict = await c.post(
            '/api/v1/jobs/song/studio-sync',
            json={
                'expected_sync_version': st1['sync_version'],
                'expected_structure_version': 1,
                'expected_chord_version': 0,  # stale!
                'section_id': 'verse',
                'new_section_start': 4.0,
                'new_section_end': 8.0,
                'bars': st1['bars'],
                'section_chords': [{'start': 4.0, 'end': 8.0, 'symbol': 'Dm7'}],
            },
        )
        assert conflict.status_code == 409

        # Attempting to pull 'verse' start back to 3.5s (overlapping intro's confirmed Cmaj7 [2.0, 4.0])
        # WITHOUT allow_neighbor_chord_override must warn/reject with 409 so neighbor work isn't silently eaten:
        bars_overlap = [
            {'number': 1, 'start': 0.0, 'end': 2.0},
            {'number': 2, 'start': 2.0, 'end': 3.5},
            {'number': 3, 'start': 3.5, 'end': 6.0},
            {'number': 4, 'start': 6.0, 'end': 8.0},
            {'number': 5, 'start': 8.0, 'end': 10.0},
            {'number': 6, 'start': 10.0, 'end': 12.0},
        ]
        neighbor_guard = await c.post(
            '/api/v1/jobs/song/studio-sync',
            json={
                'expected_sync_version': st1['sync_version'],
                'expected_structure_version': st1['structure_version'],
                'expected_chord_version': st1['chord_version'],
                'section_id': 'verse',
                'new_section_start': 3.5,
                'new_section_end': 8.0,
                'bars': bars_overlap,
                'section_chords': [{'start': 3.5, 'end': 8.0, 'symbol': 'Dm7'}],
                'allow_neighbor_chord_override': False,
            },
        )
        assert neighbor_guard.status_code == 409
        assert '相鄰段落已確認的和弦' in neighbor_guard.json()['detail']

        # Verify intro's Cmaj7 [2.0, 4.0] and structure [0..4, 4..8, 8..12] are completely intact:
        after = (await c.get('/api/v1/jobs/song/studio-state')).json()
        assert after['structure_version'] == st1['structure_version']
        assert after['chord_version'] == st1['chord_version']
        assert [(s['id'], s['start'], s['end']) for s in after['structure']['sections']] == [
            ('intro', 0.0, 4.0),
            ('verse', 4.0, 8.0),
            ('chorus', 8.0, 12.0),
        ]

        # With explicit allow_neighbor_chord_override=True, intro's [2.0, 3.5] stays Cmaj7 and [3.5, 8.0] becomes Dm7,
        # AND undo restores the previous state across all stores!
        approved = await c.post(
            '/api/v1/jobs/song/studio-sync',
            json={
                'expected_sync_version': st1['sync_version'],
                'expected_structure_version': st1['structure_version'],
                'expected_chord_version': st1['chord_version'],
                'section_id': 'verse',
                'new_section_start': 3.5,
                'new_section_end': 8.0,
                'bars': bars_overlap,
                'section_chords': [{'start': 3.5, 'end': 8.0, 'symbol': 'Dm7'}],
                'allow_neighbor_chord_override': True,
            },
        )
        assert approved.status_code == 200
        st2 = approved.json()
        assert [(s['id'], s['start'], s['end']) for s in st2['structure']['sections']] == [
            ('intro', 0.0, 3.5),
            ('verse', 3.5, 8.0),
            ('chorus', 8.0, 12.0),
        ]

        undone = await c.post(
            '/api/v1/jobs/song/studio-sync/undo',
            json={
                'expected_sync_version': st2['sync_version'],
                'expected_structure_version': st2['structure_version'],
                'expected_chord_version': st2['chord_version'],
            },
        )
        assert undone.status_code == 200
        restored = undone.json()
        assert [(s['id'], s['start'], s['end']) for s in restored['structure']['sections']] == [
            ('intro', 0.0, 4.0),
            ('verse', 4.0, 8.0),
            ('chorus', 8.0, 12.0),
        ]
        confirmed_after_undo = [
            (seg['start'], seg['end'], seg['symbol'])
            for seg in restored['chord_practice']['segments']
            if seg['status'] == 'confirmed'
        ]
        assert confirmed_after_undo == [(2.0, 4.0, 'Cmaj7')]


@pytest.mark.asyncio
async def test_studio_sync_builds_on_the_working_score_and_keeps_its_other_edits(studio_env):
    # PBI-09d: every view edits one working score. A studio save must start from the song's current working
    # score (lyrics, sections, roots, grid made elsewhere), not from the original analysis.
    working = studio_env.job.score.model_dump(mode='json')
    working['provenance']['parameters'] = {**working['provenance'].get('parameters', {}), 'analysis_source_job_id': 'song'}
    working['bar_notes'] = [{'bar': 3, 'lyric': '主歌第一句', 'notation': ''}]
    # PBI-09d-2: a hand edit on the chord page in another section (chorus) must survive a verse save.
    working['chords'][2] = {**working['chords'][2], 'symbol': 'Dm', 'origin': 'user', 'edited': True}
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as c:
        saved = await c.post('/revisions', json={'score': working})
        assert saved.status_code == 200, saved.text
        assert (await c.get('/jobs/song/working-score')).json()['score']['bar_notes'][0]['lyric'] == '主歌第一句'
        initial = (await c.get('/api/v1/jobs/song/studio-state')).json()
        res = await c.post('/api/v1/jobs/song/studio-sync', json={
            'expected_sync_version': initial['sync_version'],
            'expected_structure_version': initial['structure_version'],
            'expected_chord_version': initial['chord_version'],
            'section_id': 'verse', 'new_section_start': 4.0, 'new_section_end': 8.0,
            'bars': [{'number': n + 1, 'start': n * 2.0, 'end': n * 2.0 + 2.0} for n in range(6)],
            'section_chords': [{'start': 4.0, 'end': 6.0, 'symbol': 'Fmaj7'}, {'start': 6.0, 'end': 8.0, 'symbol': 'G7'}],
        })
        assert res.status_code == 200, res.text
        current = (await c.get('/jobs/song/working-score')).json()['score']
        st = (await c.get('/api/v1/jobs/song/studio-state')).json()
        undone = await c.post('/api/v1/jobs/song/studio-sync/undo', json={
            'expected_sync_version': st['sync_version'], 'expected_structure_version': st['structure_version'],
            'expected_chord_version': st['chord_version']})
        assert undone.status_code == 200, undone.text
        after_undo = (await c.get('/jobs/song/working-score')).json()['score']
    assert [c['symbol'] for c in current['chords'] if 4.0 <= c['start'] < 8.0] == ['Fmaj7', 'G7']
    assert [c['symbol'] for c in current['chords'] if c['start'] >= 8.0] == ['Dm']
    assert [(n['bar'], n['lyric']) for n in current['bar_notes']] == [(3, '主歌第一句')]
    # Undo returns the working score to how it was before the studio save, lyric included.
    assert [c['symbol'] for c in after_undo['chords']] == ['C', 'Am', 'Dm']
    assert [(n['bar'], n['lyric']) for n in after_undo['bar_notes']] == [(3, '主歌第一句')]
