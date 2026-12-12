"""Backup observability never mistakes an attempt for a completed backup."""
import json
import os
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).parent))
import pytest
import backup_work as backup
from host_activity import maintenance_status


def test_completed_backup_survives_later_failure_and_skip(tmp_path):
    status = tmp_path / 'maintenance/status.json'
    work = tmp_path / 'work'; work.mkdir()
    def complete(*args, **kwargs):
        return dict(status='complete', manifest='backups/manifests/good.json', manifest_sha256='a'*64, files=4)
    backup.observed_backup(work, None, status_file=status, clock=lambda: 100, runner=complete)
    first = json.loads(status.read_text())
    assert first['last_success']['snapshot_at'] == 100
    assert status.stat().st_mode & 0o777 == 0o600
    def fail(*args, **kwargs): raise OSError('secret token/private/song')
    with pytest.raises(OSError):
        backup.observed_backup(work, None, status_file=status, clock=lambda: 200, runner=fail)
    assert json.loads(status.read_text())['last_success'] == first['last_success']
    assert 'secret' not in status.read_text()
    view = maintenance_status(work, status, now=210)
    assert view['backup']['state'] == 'failed'
    assert view['backup']['last_success_at'] == 100
    def skip(*args, **kwargs): raise backup.BackupSkipped('analysis')
    with pytest.raises(backup.BackupSkipped):
        backup.observed_backup(work, None, status_file=status, clock=lambda: 300, runner=skip)
    view = maintenance_status(work, status, now=310)
    assert view['backup']['state'] == 'deferred'
    assert view['backup']['last_success_at'] == 100
    assert not list(work.iterdir())


def test_pending_edits_missing_corrupt_and_interrupted_are_not_healthy(tmp_path):
    work = tmp_path / 'work'; work.mkdir()
    status = tmp_path / 'status.json'
    assert maintenance_status(work, status, now=100)['backup']['state'] == 'unknown'
    status.write_text('not json')
    assert maintenance_status(work, status, now=100)['backup']['state'] == 'unknown'
    status.write_text(json.dumps(dict(state='running', started_at=100, last_success=None)))
    assert maintenance_status(work, status, now=200)['backup']['state'] == 'running'
    assert maintenance_status(work, status, now=2000)['backup']['state'] == 'interrupted'
    status.write_text(json.dumps(dict(state='complete', finished_at=110, last_success=dict(snapshot_at=100, completed_at=110))))
    database = work / 'chord-practice.sqlite3'; database.touch(); os.utime(database,(120,120))
    assert maintenance_status(work, status, now=130)['backup']['state'] == 'pending'
    os.utime(database,(90,90))
    assert maintenance_status(work, status, now=50000)['backup']['state'] == 'complete'
    wal = work / 'chord-practice.sqlite3-wal'; wal.touch(); os.utime(wal,(140,140))
    assert maintenance_status(work, status, now=150)['backup']['state'] == 'pending'
    assert 'disk_available_bytes' in maintenance_status(work,status)


def test_status_cannot_be_inside_work_or_overwrite_inflight_attempt(tmp_path):
    work = tmp_path / 'work'; work.mkdir()
    with pytest.raises(ValueError): backup.observed_backup(work,None,status_file=work/'state.json')
    status = tmp_path / 'status.json'
    def nested(*args, **kwargs):
        before = status.read_text()
        with pytest.raises(backup.BackupSkipped): backup.observed_backup(work,None,status_file=status)
        assert status.read_text() == before
        return dict(status='complete',manifest='backups/manifests/good.json',manifest_sha256='a'*64,files=0)
    backup.observed_backup(work,None,status_file=status,runner=nested)


def test_verify_cloud_fixture_cleans_studio_sync_and_revisions_back_to_exact_baseline(tmp_path, monkeypatch):
    import importlib.util
    import sqlite3

    repo_backend = Path(__file__).resolve().parents[2] / 'backend'
    monkeypatch.syspath_prepend(str(repo_backend))
    spec = importlib.util.spec_from_file_location('verify_cloud_fixture', Path(__file__).with_name('verify_cloud_fixture.py'))
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)

    root = tmp_path / 'srv'
    work = root / 'work'
    work.mkdir(parents=True)
    monkeypatch.setattr(fixture, 'ROOT', root)
    monkeypatch.setattr(fixture, 'WORK', work)
    monkeypatch.setattr(fixture, 'MARKER', root / 'cloud-verification-fixture.json')

    from app.services.revisions import RevisionStore
    from app.services.jobs import JobStore
    from app.services.root_practice import RootPracticeStore, initial_document
    from app.services.song_structure import SongStructureStore
    from app.models.jobs import AnalysisJob, JobStatus
    from app.models.score import SongScore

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
    RootPracticeStore(work / 'root-practice.sqlite3').save('real-user-song', initial_document(user_job), 0)
    SongStructureStore(work / 'song-structure.sqlite3')
    rev_store = RevisionStore(work / 'revisions')
    rev_store.save(user_score, revision_id='user-rev-1')

    fixture.seed()
    seeded_id = json.loads(fixture.MARKER.read_text())['job_id']

    # Simulate live POST /studio-sync creating studio-sync.sqlite3 and a revision for seeded_id:
    from app.services.studio_sync import StudioSyncStore
    sync_store = StudioSyncStore(work / 'studio-sync.sqlite3')
    temp_rev = rev_store.save(
        SongScore.model_validate({
            'song': {'title': 'Cloud persistence verification (temporary)', 'duration_seconds': 12.0},
            'provenance': {'parameters': {'analysis_source_job_id': seeded_id}},
        })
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
