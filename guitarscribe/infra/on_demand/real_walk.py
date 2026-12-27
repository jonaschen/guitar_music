"""Walk the app with private copies of real songs before a release (PBI-16a).

  prepare   Copy the newest cloud backup into output/real-walk and pick one song of each kind.
  serve     Run the app on that copy, on this computer only.
  check     Compare every walked song with the backup: the walk undoes what it does, so nothing may differ.

Reads the private bucket only. Never wakes the VM, never writes to the cloud, and never serves any
other work directory. The songs stay under output/, which Git ignores: this repository is public.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys

from backup_work import MAX_RESTORE_BYTES, validate_manifest

ROOT = Path(__file__).resolve().parents[2]
MIN_SECONDS, MIN_CHORDS = 60, 20
PORT = 4199


class WalkError(Exception):
    pass


# Picked in this order, one song each. The rarest kinds come first so a common one cannot use them up.
ROLES = (
    ('most_filled', lambda s: s['edits'] > 0, lambda s: s['edits']),
    ('hand_grid', lambda s: s['hand_grid'], lambda s: s['chords']),
    ('six_eight', lambda s: s['meter'] == '6/8' or s['suggested_meter'] == 6, lambda s: s['duration']),
    ('no_grid', lambda s: s['timing'] == 'unmetered' and not s['suggested_meter'], lambda s: s['duration']),
    ('suggested', lambda s: s['timing'] == 'unmetered' and s['suggested_meter'], lambda s: s['duration']),
    ('metered', lambda s: s['timing'] == 'metered' and not s['hand_grid'], lambda s: s['duration']),
)


def select_songs(songs, wanted=None):
    chosen = [dict(role='reported') | s for s in songs if wanted and s['job'].startswith(wanted)]
    if wanted and len(chosen) != 1:
        raise WalkError('The newest backup does not have that song')
    left = [s for s in songs if s['duration'] >= MIN_SECONDS and s['chords'] >= MIN_CHORDS
            and s['job'] not in {c['job'] for c in chosen}]
    for role, fits, size in ROLES:
        found = sorted((s for s in left if fits(s)), key=lambda s: (-size(s), s['job']))
        if found:
            chosen.append(dict(role=role) | found[0])
            left.remove(found[0])
    return chosen


def missing_roles(chosen):
    return [role for role, _, _ in ROLES if role not in {c['role'] for c in chosen}]


def safe_run_directory(root, path):
    allowed, path = Path(root).resolve() / 'output/real-walk/run', Path(path)
    if path.resolve() != allowed / 'work' or not path.is_dir():
        raise WalkError(f'Only the private copy {allowed / "work"} may be used')
    return path.resolve()


def newest_manifest(names):
    found = sorted(n for n in names if n.endswith('.json') and '/manifests/2' in n)
    if not found:
        raise WalkError('No backup was found')
    return found[-1]


def fetch_files(files, cache, target, download):
    """Put backup files under target; blobs are kept by SHA-256, so the next walk downloads only what changed."""
    cache.mkdir(parents=True, exist_ok=True)
    wanted = {r['sha256']: r['blob'] for r in files.values() if not (cache / r['sha256']).is_file()}
    if wanted:
        incoming = cache.with_name(cache.name + '-incoming')
        shutil.rmtree(incoming, ignore_errors=True)
        incoming.mkdir()
        try:
            download(list(wanted.values()), incoming)
            for digest in wanted:
                with (incoming / digest).open('rb') as stream:
                    if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
                        raise WalkError('A downloaded file does not match the backup')
                (incoming / digest).rename(cache / digest)
        finally:
            shutil.rmtree(incoming, ignore_errors=True)
    for name, record in files.items():
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(cache / record['sha256'], path)


CHORD = ('id', 'symbol', 'start', 'end', 'origin', 'edited', 'voicing_id')


def _content(score):
    """What a player can see or has written; computed extras such as the voicing list are left out."""
    def rows(name, keys):
        return [{k: row.get(k) for k in keys} for row in score.get(name) or []]
    analysis, guitar = score.get('analysis') or {}, score.get('guitar') or {}
    parameters = (score.get('provenance') or {}).get('parameters') or {}
    return {'chords': rows('chords', CHORD), 'beats': rows('beats', ('time', 'beat', 'measure')),
            **{k: score.get(k) or None for k in ('bar_notes', 'sections', 'song_range', 'lyrics', 'melody')},
            **{'analysis.' + k: analysis.get(k) for k in ('timing_status', 'bpm', 'time_signature')},
            **{'guitar.' + k: guitar.get(k) for k in ('capo', 'tuning')},
            'transpose': (score.get('key_context') or {}).get('transpose_semitones'),
            'hand_grid': {k: v for k, v in parameters.items() if k.startswith('manual_grid_')}}


def compare_scores(before, after):
    a, b = _content(before), _content(after)
    return [name for name in a if a[name] != b[name]]


def _read(path):
    return sqlite3.connect(f'file:{path}?mode=ro', uri=True)


def current_score(work, job):
    path = work / 'revisions/guitarscribe.sqlite3'
    if not path.is_file():
        return None
    with _read(path) as db:
        row = db.execute('SELECT r.payload FROM job_current_revisions c JOIN revisions r ON r.id = c.revision_id '
                         'WHERE c.job_id = ?', (job,)).fetchone()
    if not row:
        return None
    score = json.loads(row[0])
    return score.get('score', score)


def require_revision(work, revision):
    with _read(work / 'revisions/guitarscribe.sqlite3') as db:
        if not db.execute('SELECT 1 FROM revisions WHERE id = ?', (revision,)).fetchone():
            raise WalkError('That version is not in the newest backup yet; back up again after the practice ends')


def describe_songs(work, suggest):
    with _read(work / 'jobs/jobs.sqlite3') as db:
        jobs = [(job, json.loads(payload).get('score')) for job, payload in db.execute('SELECT id, payload FROM jobs')]
    revisions = {}
    if (work / 'revisions/guitarscribe.sqlite3').is_file():
        with _read(work / 'revisions/guitarscribe.sqlite3') as db:
            revisions = dict(db.execute('SELECT job_id, revision_id FROM job_current_revisions'))
    for job, original in jobs:
        if not original:
            continue
        score = current_score(work, job) or original
        suggestion = None
        evidence = work / f'jobs/{job}/timing-rejection.json'
        if original['analysis'].get('timing_status') == 'unmetered' and evidence.is_file():
            data = json.loads(evidence.read_text())
            suggestion = suggest(data.get('beats'), data.get('downbeats'), original['song']['duration_seconds'])
        yield dict(job=job, revision=revisions.get(job), title=original['song'].get('title') or job,
                   chords=len(score['chords']), duration=original['song']['duration_seconds'],
                   timing=score['analysis'].get('timing_status'), meter=score['analysis'].get('time_signature'),
                   hand_grid=bool(_content(score)['hand_grid']),
                   edits=len(score.get('bar_notes') or []) + sum(bool(c.get('edited')) for c in score['chords']),
                   suggested_meter=suggestion and suggestion['beats_per_bar'])


def _gcloud(*args, **options):
    result = subprocess.run(['gcloud', 'storage', *args], capture_output=True, text=True, timeout=900, **options)
    if result.returncode:
        raise WalkError('The private bucket could not be read; check the local gcloud login')
    return result.stdout


def prepare(root, job=None, revision=None):
    config = json.loads((root / 'infra/on_demand/deployment.json').read_text())
    bucket, home = f"gs://{config['bucket']}/", root / 'output/real-walk'
    home.mkdir(parents=True, exist_ok=True)
    name = newest_manifest(line.removeprefix(bucket) for line in _gcloud('ls', bucket + 'backups/manifests/').split())
    _gcloud('cp', bucket + name, str(home / 'manifest.json'))
    manifest = json.loads((home / 'manifest.json').read_text())
    validate_manifest(manifest, max_bytes=MAX_RESTORE_BYTES)

    def download(blobs, folder):
        _gcloud('cp', '-I', str(folder), input='\n'.join(bucket + b for b in blobs))
    shutil.rmtree(home / 'run', ignore_errors=True)
    files, work = manifest['files'], home / 'run/work'
    fetch_files({n: r for n, r in files.items() if n.endswith(('.sqlite3', '.json'))}, home / 'cache', work, download)
    sys.path.insert(0, str(root / 'backend'))
    from app.services.grid_suggestion import suggest_grid
    chosen = select_songs(list(describe_songs(work, suggest_grid)), job)
    if revision:
        require_revision(work, revision)
        chosen[0]['revision'] = revision
    if not chosen:
        raise WalkError('The backup has no song to walk')
    folders = tuple(f"jobs/{c['job']}/" for c in chosen)
    fetch_files({n: r for n, r in files.items() if n.startswith(folders)}, home / 'cache', work, download)
    for c in chosen:
        with _read(work / 'jobs/jobs.sqlite3') as db:
            original = json.loads(db.execute('SELECT payload FROM jobs WHERE id = ?', (c['job'],)).fetchone()[0])['score']
        (home / f"run/before-{c['job']}.json").write_text(json.dumps(current_score(work, c['job']) or original))
    (home / 'run/songs.json').write_text(json.dumps(dict(backup=name, songs=chosen), ensure_ascii=False, indent=1))
    print('backup', name)
    for c in chosen:
        print(f"{c['role']:12} {c['job'][:8]} {c['title'][:28]}  {c['duration']:.0f}s  {c['chords']} chords  {c['edits']} edits")
    if missing_roles(chosen):
        print('no song of this kind:', ', '.join(missing_roles(chosen)))
    if job:
        opened = f'revision={revision}' if revision else f"job={chosen[0]['job']}"
        print(f'then: real_walk.py serve, and open http://127.0.0.1:{PORT}/?{opened}')


def serve(root, port):
    work = safe_run_directory(root, root / 'output/real-walk/run/work')
    import os
    os.environ.update(GUITARSCRIBE_WORK_DIR=str(work), GUITARSCRIBE_KEEP_SONGS='true', GUITARSCRIBE_YOUTUBE_ENABLED='false',
                      GUITARSCRIBE_RHYTHM_PATTERNS_DIR=str(root / 'rhythm-patterns'))
    sys.path.insert(0, str(root / 'backend'))
    from fastapi import FastAPI
    from fastapi.staticfiles import StaticFiles
    import uvicorn
    from app.api import app as api
    site = FastAPI()
    site.mount('/backend', api)
    site.mount('/', StaticFiles(directory=root / 'frontend/dist', html=True))
    uvicorn.run(site, host='127.0.0.1', port=port, log_level='warning')


def check(root):
    run, failed = root / 'output/real-walk/run', False
    work = safe_run_directory(root, run / 'work')
    for song in json.loads((run / 'songs.json').read_text())['songs']:
        after = current_score(work, song['job'])
        different = compare_scores(json.loads((run / f"before-{song['job']}.json").read_text()), after) if after else []
        failed |= bool(different)
        print(f"{song['role']:12} {song['job'][:8]}", 'CHANGED: ' + ', '.join(different) if different else
              'same as the backup' if after else 'never saved')
    return failed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=('prepare', 'serve', 'check'))
    parser.add_argument('--port', type=int, default=PORT)
    parser.add_argument('--job', help='also copy this song, first (id or its first 8 characters, as in a report)')
    parser.add_argument('--revision', help='open this saved version of --job')
    args = parser.parse_args(argv)
    try:
        if args.command == 'prepare':
            return prepare(ROOT, args.job, args.revision)
        if args.command == 'serve':
            return serve(ROOT, args.port)
        return int(check(ROOT))
    except WalkError as error:
        print(error, file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
