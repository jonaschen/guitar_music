"""Cloud VM wrapper; local installations continue using app.web directly."""
from collections import OrderedDict
import json
import fcntl
import math
import os
import sqlite3
import shutil
import threading
import time
from contextlib import closing
from pathlib import Path

_LIBRARY_CACHE_MAX = 16
_LIBRARY_MATURITY_NS = 50_000_000
_LIBRARY_LOCK = threading.Lock()
_LIBRARY_CACHE: OrderedDict[tuple, list[dict]] = OrderedDict()


def _sqlite_family_signature(db_path: Path, now_ns: int) -> tuple[tuple, bool]:
    entries = []
    mature = True
    for suffix in ('', '-wal', '-shm', '-journal'):
        candidate = Path(str(db_path) + suffix)
        try:
            st = candidate.stat()
        except FileNotFoundError:
            entries.append((suffix, None))
            continue
        if now_ns - max(st.st_mtime_ns, st.st_ctime_ns) < _LIBRARY_MATURITY_NS:
            mature = False
        entries.append((suffix, st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns))
    return tuple(entries), mature


def song_library(work):
    work = Path(work)
    jobs_db = work / 'jobs/jobs.sqlite3'
    if not jobs_db.is_file():
        return []
    rev_db = work / 'revisions/guitarscribe.sqlite3'
    now_ns = time.time_ns()
    jobs_sig, jobs_mature = _sqlite_family_signature(jobs_db, now_ns)
    rev_sig, rev_mature = _sqlite_family_signature(rev_db, now_ns)
    cache_key = (str(work.resolve()), jobs_sig, rev_sig)
    if jobs_mature and rev_mature:
        with _LIBRARY_LOCK:
            cached = _LIBRARY_CACHE.get(cache_key)
            if cached is not None:
                _LIBRARY_CACHE.move_to_end(cache_key)
                return [dict(item) for item in cached]

    revisions = {}
    if rev_db.is_file():
        with closing(sqlite3.connect(rev_db.resolve().as_uri() + '?mode=ro', uri=True)) as db:
            for revision, payload in db.execute('SELECT id,payload FROM revisions ORDER BY created_at DESC'):
                score = json.loads(payload)
                params = score.get('provenance', {}).get('parameters', {}) or {}
                job = params.get('candidate_source_job_id') or params.get('analysis_source_job_id')
                if not job:
                    job = next((e.get('source_job_id') for e in score.get('melody_edits', []) if e.get('source_job_id')), None)
                if job and job not in revisions:
                    revisions[job] = revision
    songs = []
    with closing(sqlite3.connect(jobs_db.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        for (payload,) in db.execute('SELECT payload FROM jobs ORDER BY updated_at DESC'):
            job = json.loads(payload)
            if job.get('status') == 'completed' and job.get('score'):
                songs.append(dict(job_id=job['id'], title=job['score']['song'].get('title') or '未命名歌曲',
                                  revision_id=revisions.get(job['id'])))

    after_ns = time.time_ns()
    jobs_after, jobs_after_mature = _sqlite_family_signature(jobs_db, after_ns)
    rev_after, rev_after_mature = _sqlite_family_signature(rev_db, after_ns)
    after_key = (str(work.resolve()), jobs_after, rev_after)
    if after_key == cache_key and jobs_after_mature and rev_after_mature:
        with _LIBRARY_LOCK:
            _LIBRARY_CACHE[after_key] = [dict(item) for item in songs]
            _LIBRARY_CACHE.move_to_end(after_key)
            while len(_LIBRARY_CACHE) > _LIBRARY_CACHE_MAX:
                _LIBRARY_CACHE.popitem(last=False)
    return songs


def analysis_request(method, path):
    return method == 'POST' and (path in ('/backend/api/v1/jobs', '/backend/api/v1/youtube-jobs')
        or (path.startswith('/backend/api/v1/jobs/') and path.endswith('/retry'))
        or path.endswith('/song-structure/analysis') or path.endswith('/root-candidates'))


def user_activity(method, path):
    if path in ('/backend/health', '/backend/cloud/prepare-stop'):
        return False
    if method not in ('GET', 'HEAD', 'OPTIONS'):
        return True
    return path in ('/', '/index.html') or '/audio' in path


class StopBlockedError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _default_backup_runner(work: Path) -> bool:
    import subprocess
    import sys
    import urllib.request

    bucket = os.environ.get('GUITARSCRIBE_BACKUP_BUCKET', '').strip()
    if not bucket:
        try:
            req = urllib.request.Request(
                'http://metadata.google.internal/computeMetadata/v1/instance/attributes/guitarscribe-bucket',
                headers={'Metadata-Flavor': 'Google'},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                bucket = resp.read().decode().strip()
        except OSError:
            return False
    if not bucket or not all(c.isalnum() or c in '.-_' for c in bucket):
        return False
    backup_script = Path(__file__).with_name('backup_work.py')
    if not backup_script.is_file():
        return False
    temp_root = os.environ.get('GUITARSCRIBE_BACKUP_TEMP_ROOT', '/srv/guitarscribe/backup-tmp')
    status_file = os.environ.get('GUITARSCRIBE_BACKUP_STATUS_FILE', '/srv/guitarscribe/maintenance/backup-status.json')
    try:
        proc = subprocess.run(
            [
                sys.executable,
                str(backup_script),
                'backup',
                '--work',
                str(work),
                '--bucket',
                bucket,
                '--temp-root',
                temp_root,
                '--status-file',
                status_file,
                '--attempts',
                '1',
            ],
            capture_output=True,
            text=True,
            timeout=150,
            check=False,
        )
        # "skipped" (another backup holds the lock, or analysis is active) exits 0
        # but publishes no manifest: it must not let the VM stop.
        return proc.returncode == 0 and '"skipped"' not in (proc.stdout or '')
    except (OSError, subprocess.TimeoutExpired):
        return False


def prepare_stop(work, stop_marker, *, backup_runner=None):
    work = Path(work)
    stop_marker = Path(stop_marker)
    if active_analysis(work):
        raise StopBlockedError(409, '目前仍有分析工作正在執行，請等待完成或取消後再休息。')
    runner = _default_backup_runner if backup_runner is None else backup_runner
    if not runner(work):
        raise StopBlockedError(503, '停機前備份尚未完成，主機保持開啟以保護您的練習稿。')
    if active_analysis(work):
        raise StopBlockedError(409, '目前仍有分析工作正在執行，請等待完成或取消後再休息。')
    stop_marker.parent.mkdir(parents=True, exist_ok=True)
    stop_marker.write_text(f'{time.time():.6f}\n')
    return {'ok': True, 'ready_to_stop': True}


def active_analysis(work):
    """Uncertain state inhibits idle shutdown, not the platform's hard stop."""
    work = Path(work)
    database = work / 'jobs/jobs.sqlite3'
    try:
        if database.exists():
            with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)) as db:
                for (payload,) in db.execute('SELECT payload FROM jobs'):
                    if json.loads(payload)['status'] not in ('completed', 'failed', 'cancelled'):
                        return True
        for state in work.glob('structure-analysis/*/state.json'):
            if json.loads(state.read_text()).get('state') in ('running', 'cancelling'):
                return True
        candidate_lock = work / 'jobs/.root-candidate.lock'
        if candidate_lock.exists():
            with candidate_lock.open('r') as lock:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return True
    except (OSError, ValueError, sqlite3.Error, KeyError):
        return True
    return False


def recover_boot_state(work, boot_id, *, stop_marker=None):
    """A new kernel boot cannot retain any previous analysis process or scope."""
    work = Path(work)
    marker = work / '.cloud-boot-id'
    previous = marker.read_text().strip() if marker.exists() else None
    if previous == boot_id:
        return False
    if stop_marker is not None:
        Path(stop_marker).unlink(missing_ok=True)
    for state in work.glob('structure-analysis/*/state.json'):
        with (state.parent / '.state.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                record = json.loads(state.read_text())
            except ValueError:
                continue  # Existing manager exposes corrupt records as failed.
            if not isinstance(record, dict):
                continue
            if record.get('state') in ('running', 'cancelling'):
                # Never signal a PID copied from another kernel boot: it may now
                # belong to an unrelated process. Saved practice is independent.
                record.update(state='interrupted', owner=None, process=None, unit=None)
                temporary = state.with_suffix('.cloud-recovery.tmp')
                temporary.write_text(json.dumps(record, ensure_ascii=False))
                temporary.replace(state)
    marker.write_text(boot_id + '\n')
    return True


def maintenance_status(work, status_file, *, now=None):
    """Bounded public-to-the-owner summary; never returns backup paths or errors."""
    now = time.time() if now is None else now
    def stamp(value):
        return value if type(value) in (int, float) and math.isfinite(value) and 0 <= value <= now + 60 else None
    state, last_success, started, finished, snapshot_at = 'unknown', None, None, None, None
    try:
        path = Path(status_file)
        if path.stat().st_size > 16384: raise ValueError('Oversized status')
        raw = json.loads(path.read_text())
        if not isinstance(raw, dict): raise ValueError('Invalid status')
        started, finished = stamp(raw.get('started_at')), stamp(raw.get('finished_at'))
        success = raw.get('last_success') or {}
        if not isinstance(success, dict): raise ValueError('Invalid completion')
        snapshot_at, last_success = stamp(success.get('snapshot_at')), stamp(success.get('completed_at'))
        state = raw.get('state')
        if state not in ('complete','running','deferred','failed','interrupted'): state = 'unknown'
        if state == 'running' and (started is None or now-started > 1200): state = 'interrupted'
        if state == 'complete' and (snapshot_at is None or last_success is None): state = 'unknown'
    except (OSError, ValueError, TypeError):
        state = 'unknown'
    latest_edit = 0
    try:
        work = Path(work)
        for pattern in ('*.sqlite3*', 'revisions/*.sqlite3*', 'jobs/*.sqlite3*'):
            for path in work.glob(pattern):
                if path.is_file(): latest_edit = max(latest_edit, path.stat().st_mtime)
        available = shutil.disk_usage(work).free
    except OSError:
        available = None
        if state == 'complete': state = 'unknown'
    if state == 'complete' and snapshot_at < latest_edit: state = 'pending'
    return dict(backup=dict(state=state, last_success_at=last_success,
                           snapshot_at=snapshot_at, last_attempt_at=started, finished_at=finished),
                disk_available_bytes=available, disk_low=available is not None and available < 3*1024**3)


def create_app():
    from fastapi import Request, HTTPException
    from starlette.responses import JSONResponse
    from app.api import app as api
    from app.web import create_app as web_app
    work = Path(os.environ['GUITARSCRIBE_WORK_DIR'])
    work.mkdir(parents=True, exist_ok=True)
    activity = Path(os.environ.get('GUITARSCRIBE_ACTIVITY_FILE', '/run/guitarscribe/activity'))
    stop_marker = Path(os.environ.get('GUITARSCRIBE_STOP_FILE', str(activity.with_name('stop-requested'))))
    recover_boot_state(work, Path('/proc/sys/kernel/random/boot_id').read_text().strip(), stop_marker=stop_marker)
    # Reuse existing interrupted-job recovery, before idle checks/backup timers.
    from app.api import get_job_service
    from app.song_structure_api import get_structure_analysis_jobs
    get_job_service()
    manager = get_structure_analysis_jobs()
    for state in manager.root.glob('*/state.json'):
        manager._recover(state.parent)

    @api.get('/cloud/library')
    def library():
        return {'songs': song_library(os.environ['GUITARSCRIBE_WORK_DIR'])}

    @api.get('/cloud/maintenance')
    def maintenance():
        return maintenance_status(work, os.environ.get('GUITARSCRIBE_BACKUP_STATUS_FILE', '/srv/guitarscribe/maintenance/backup-status.json'))

    @api.post('/cloud/activity')
    def heartbeat(request: Request):
        if request.headers.get('x-guitarscribe-activity') != 'visible':
            raise HTTPException(403)
        stop_marker.unlink(missing_ok=True)
        activity.touch()
        return {'ok': True}

    @api.post('/cloud/prepare-stop')
    def request_prepare_stop(request: Request):
        if request.headers.get('x-guitarscribe-control') != 'prepare-stop':
            raise HTTPException(403)
        try:
            return prepare_stop(work, stop_marker)
        except StopBlockedError as exc:
            raise HTTPException(exc.status, exc.detail) from exc

    # Cloud routes remain behind the existing authentication gate.
    app = web_app()

    async def wrapped(scope, receive, send):
        if scope['type'] != 'http':
            return await app(scope, receive, send)
        path, method = scope['path'], scope['method']
        try:
            stop_at = float(dict(scope.get('headers', [])).get(b'x-guitarscribe-stop-at', b'0'))
        except ValueError:
            stop_at = 0
        if analysis_request(method, path) and (not math.isfinite(stop_at) or stop_at - time.time() < 30 * 60):
            response = JSONResponse({'detail': '本輪雲端使用剩不到 30 分鐘，暫停新增分析。已存進度會保留；主機停止後可重新啟動。'}, status_code=409)
            return await response(scope, receive, send)
        async def tracked(message):
            if (message['type'] == 'http.response.start' and message['status'] < 400
                    and user_activity(method, path)):
                activity.touch()
            await send(message)
        return await app(scope, receive, tracked)
    return wrapped


def idle_due(work, activity, *, now=None, uptime=None, idle_seconds=1800, stop_marker=None):
    now = time.time() if now is None else now
    uptime = float(Path('/proc/uptime').read_text().split()[0]) if uptime is None else uptime
    if active_analysis(work):
        return False
    marker = Path(activity).with_name('stop-requested') if stop_marker is None else Path(stop_marker)
    if marker.is_file():
        return True
    try:
        last = Path(activity).stat().st_mtime
    except FileNotFoundError:
        return False
    return uptime > idle_seconds and now - last > idle_seconds


if __name__ == '__main__':
    import subprocess
    if idle_due('/srv/guitarscribe/work', '/run/guitarscribe/activity'):
        subprocess.run(['systemctl', 'poweroff'], check=True)
