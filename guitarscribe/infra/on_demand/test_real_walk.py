import base64
import hashlib
import json
import sqlite3

import pytest

import real_walk
from real_walk import (WalkError, compare_scores, fetch_files, newest_manifest, safe_run_directory,
                       select_songs)


def song(job, **changes):
    return dict(job=job, revision=None, title=job, chords=100, duration=200, timing='metered', meter='4/4',
                hand_grid=False, edits=0, suggested_meter=None) | changes


def test_each_kind_of_song_is_walked_once():
    songs = [song('plain', duration=300), song('short', duration=100), song('wanders', timing='unmetered'),
             song('steady', timing='unmetered', suggested_meter=4), song('slow-rock', timing='unmetered', suggested_meter=6),
             song('by-hand', hand_grid=True), song('filled', hand_grid=True, edits=58)]
    assert {r['role']: r['job'] for r in select_songs(songs)} == {
        'most_filled': 'filled', 'hand_grid': 'by-hand', 'six_eight': 'slow-rock', 'no_grid': 'wanders',
        'suggested': 'steady', 'metered': 'plain'}


def test_missing_kinds_are_reported_not_filled_with_another_song():
    chosen = select_songs([song('only')])
    assert [(r['role'], r['job']) for r in chosen] == [('metered', 'only')]
    assert real_walk.missing_roles(chosen) == ['most_filled', 'hand_grid', 'six_eight', 'no_grid', 'suggested']


def test_short_test_clips_are_never_chosen():
    assert select_songs([song('clip', duration=30), song('few', chords=4)]) == []


@pytest.mark.parametrize('bad', ['work', 'output/work', 'output/web-preview/work', 'output/real-walk-old', 'output/real-walk/../work'])
def test_only_the_private_copy_can_be_served(tmp_path, bad):
    (tmp_path / 'output/real-walk/run/work').mkdir(parents=True)
    assert safe_run_directory(tmp_path, tmp_path / 'output/real-walk/run/work')
    with pytest.raises(WalkError):
        safe_run_directory(tmp_path, tmp_path / bad)


def test_a_link_out_of_the_copy_is_refused(tmp_path):
    (tmp_path / 'output/real-walk/run').mkdir(parents=True); (tmp_path / 'output/work').mkdir()
    (tmp_path / 'output/real-walk/run/work').symlink_to(tmp_path / 'output/work')
    with pytest.raises(WalkError):
        safe_run_directory(tmp_path, tmp_path / 'output/real-walk/run/work')


def record(data):
    digest = hashlib.sha256(data).hexdigest()
    return dict(sha256=digest, blob=f'backups/blobs/sha256/{digest[:2]}/{digest}', generation='1', size=len(data),
                md5=base64.b64encode(hashlib.md5(data).digest()).decode())


def test_files_are_checked_and_downloaded_only_once(tmp_path):
    files = {'jobs/a/input.wav': record(b'one'), 'jobs/b/input.wav': record(b'one'), 'x.json': record(b'two')}
    stored = {r['blob']: d for r, d in ((files['jobs/a/input.wav'], b'one'), (files['x.json'], b'two'))}
    asked = []

    def download(blobs, folder):
        asked.append(sorted(blobs))
        for blob in blobs:
            (folder / blob.split('/')[-1]).write_bytes(stored[blob])
    for run in ('first', 'second'):
        fetch_files(files, tmp_path / 'cache', tmp_path / run, download)
        assert (tmp_path / run / 'jobs/b/input.wav').read_bytes() == b'one'
    assert asked == [sorted(stored)]
    # The walk writes into its copy; the cache must stay the backup.
    (tmp_path / 'first/x.json').write_bytes(b'edited')
    fetch_files(files, tmp_path / 'cache', tmp_path / 'third', download)
    assert (tmp_path / 'third/x.json').read_bytes() == b'two'


def test_a_damaged_download_is_refused_and_not_kept(tmp_path):
    files = {'x.json': record(b'two')}
    with pytest.raises(WalkError):
        fetch_files(files, tmp_path / 'cache', tmp_path / 'run',
                    lambda blobs, folder: [(folder / b.split('/')[-1]).write_bytes(b'bad') for b in blobs])
    assert not list((tmp_path / 'cache').iterdir())


def test_the_newest_backup_is_used():
    names = ['backups/manifests/20261226T131347Z-b.json', 'backups/manifests/20261226T131818Z-a.json', 'backups/manifests/notes.txt']
    assert newest_manifest(names).endswith('131818Z-a.json')
    with pytest.raises(WalkError):
        newest_manifest([])


def test_what_the_player_wrote_must_come_back_exactly():
    before = dict(chords=[dict(id='a', symbol='C', start=0, end=2, available_voicings=[1])],
                  bar_notes=[dict(bar=1, lyric='詞', notation='1 2')], guitar=dict(capo=0), song_range=dict(start=0, end=None))
    same = json.loads(json.dumps(before)); same['chords'][0]['available_voicings'] = [2]
    assert compare_scores(before, same) == []
    lost = json.loads(json.dumps(before)); lost['bar_notes'][0]['lyric'] = ''; lost['guitar']['capo'] = 4
    assert compare_scores(before, lost) == ['bar_notes', 'guitar.capo']
    moved = json.loads(json.dumps(before)); moved['chords'][0]['end'] = 1.9
    assert compare_scores(before, moved) == ['chords']


def test_check_reads_the_current_version_of_each_song(tmp_path):
    work = tmp_path / 'work'; (work / 'revisions').mkdir(parents=True)
    score = dict(chords=[dict(id='a', symbol='C', start=0, end=2)], bar_notes=[], guitar=dict(capo=0))
    with sqlite3.connect(work / 'revisions/guitarscribe.sqlite3') as db:
        db.execute('CREATE TABLE revisions (id TEXT, payload TEXT)')
        db.execute('CREATE TABLE job_current_revisions (job_id TEXT, revision_id TEXT)')
        db.execute('INSERT INTO revisions VALUES (?, ?)', ('r1', json.dumps(score)))
        db.execute('INSERT INTO revisions VALUES (?, ?)', ('r2', json.dumps(score | dict(guitar=dict(capo=4)))))
        db.execute('INSERT INTO job_current_revisions VALUES (?, ?)', ('song', 'r2'))
    assert real_walk.current_score(work, 'song')['guitar']['capo'] == 4
    assert real_walk.current_score(work, 'other') is None


def test_a_reported_song_is_walked_first_even_when_it_would_not_be_picked():
    songs = [song('aaaa1111bbbb', duration=300), song('cccc2222dddd', duration=100)]
    chosen = select_songs(songs, wanted='cccc2222')
    assert [(c['role'], c['job']) for c in chosen] == [('reported', 'cccc2222dddd'), ('metered', 'aaaa1111bbbb')]
    with pytest.raises(WalkError):
        select_songs(songs, wanted='eeee3333')


def test_the_version_open_at_the_time_of_a_report_must_exist(tmp_path):
    (tmp_path / 'revisions').mkdir()
    with sqlite3.connect(tmp_path / 'revisions/guitarscribe.sqlite3') as db:
        db.execute('CREATE TABLE revisions (id TEXT, payload TEXT)')
        db.execute("INSERT INTO revisions VALUES ('r1', '{}')")
    real_walk.require_revision(tmp_path, 'r1')
    with pytest.raises(WalkError):
        real_walk.require_revision(tmp_path, 'r2')
