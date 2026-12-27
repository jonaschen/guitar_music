import importlib.util
import json
from pathlib import Path
from urllib.parse import quote

spec = importlib.util.spec_from_file_location('activity_timeline', Path(__file__).with_name('activity_timeline.py'))
tl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tl)

ORIGIN = 'https://example.run.app'


def entry(ts, method, path, status=200):
    return {'timestamp': ts, 'httpRequest': {'requestMethod': method, 'requestUrl': ORIGIN + path, 'status': status}}


def activity(ts, event):
    return entry(ts, 'GET', '/backend/api/v1/activity?ev=' + quote(json.dumps(event, ensure_ascii=False)), 204)


def test_timeline_reads_activity_events_in_taipei_time_and_drops_polling():
    entries = [
        entry('2026-12-19T12:29:00Z', 'POST', '/cloud/wake', 202),
        entry('2026-12-19T12:29:30Z', 'GET', '/cloud/status'),
        entry('2026-12-19T12:29:57Z', 'POST', '/backend/cloud/activity'),
        activity('2026-12-19T12:30:00Z', {'t': 'open', 'page': 'chords', 'j': 'abcd1234', 'sid': 'x1'}),
        activity('2026-12-19T12:30:10Z', {'t': 'edit', 's': '和弦 Bar 2 F→Am', 'sid': 'x1'}),
        entry('2026-12-19T12:30:11Z', 'POST', '/backend/revisions'),
        activity('2026-12-19T12:30:11Z', {'t': 'save', 'r': 'ok', 'sid': 'x1'}),
        activity('2026-12-19T12:30:15Z', {'t': 'play', 'm': 'source', 'from': 2.0, 'sid': 'x1'}),
        activity('2026-12-19T12:30:40Z', {'t': 'error', 'm': '這次調整會跨過其他和弦', 'sid': 'x1'}),
        entry('2026-12-19T12:31:00Z', 'PUT', '/backend/api/v1/jobs/abc/root-practice'),
        entry('2026-12-19T12:32:00Z', 'GET', '/backend/api/v1/jobs/abc/chord-practice', 503),
        entry('2026-12-19T12:33:00Z', 'POST', '/cloud/stop', 202),
    ]
    lines = tl.timeline(entries)
    text = '\n'.join(lines)
    assert lines[0].startswith('20:29:00') and '啟動主機' in lines[0]
    assert '開啟歌曲 abcd1234（chords）' in text
    assert '修改：和弦 Bar 2 F→Am' in text
    assert '播放（原曲，從 2.0 秒）' in text
    assert '畫面提示：這次調整會跨過其他和弦' in text
    assert '根音頁保存' in text
    assert '失敗 GET /backend/api/v1/jobs/<id>/chord-practice → 503' in text
    assert '備份並休息' in text
    assert 'cloud/status' not in text and '/backend/cloud/activity' not in text
    # Activity events already report saves; the raw save request is not repeated.
    assert sum('保存' in line and '根音' not in line for line in lines) == 1


def test_timeline_falls_back_to_raw_saves_for_clients_without_activity_events():
    lines = tl.timeline([entry('2026-12-19T12:30:11Z', 'POST', '/backend/revisions'),
                         entry('2026-12-19T12:30:15Z', 'POST', '/backend/scores/playback/manifest')])
    assert lines == ['20:30:11  保存工作譜', '20:30:15  播放（準備聲音）']


def test_bad_activity_payload_is_shown_without_crashing():
    lines = tl.timeline([entry('2026-12-19T12:30:00Z', 'GET', '/backend/api/v1/activity?ev=%7Bbroken', 422)])
    assert len(lines) == 1 and '無法解讀' in lines[0]


REPORT = {'t': 'report', 'id': 'ab12', 'j': 'd988f377', 'page': 'chords', 'at': 34.2, 'bar': 12, 'chord': 'Dm', 'play': True,
          'm': 'mix', 'sp': .8, 'capo': 4, 'tr': 0, 'grid': '4/4 ♩=94 從0', 'view': 'Bar 10–17', 'w': 390, 'h': 844,
          'rev': '533e5cc8-0000-4000-8000-000000000000', 'sid': 'x1'}


def test_a_report_stands_out_in_the_timeline_with_where_it_happened():
    text = '\n'.join(tl.timeline([activity('2026-12-27T01:00:00Z', REPORT),
                                  activity('2026-12-27T01:00:05Z', {'t': 'report_note', 'id': 'ab12', 'k': '拍子', 'sid': 'x1'}),
                                  activity('2026-12-27T01:00:15Z', {'t': 'report_note', 'id': 'ab12', 's': '第三拍太早', 'sid': 'x1'})]))
    assert '★ 這裡怪怪的 ab12：歌曲 d988f377・和弦譜・Bar 12・0:34・Dm' in text
    assert '★ 補充 ab12：拍子' in text and '★ 補充 ab12：第三拍太早' in text


def test_reports_are_listed_with_their_notes_and_how_to_replay_them():
    entries = [activity('2026-12-27T01:00:15Z', {'t': 'report_note', 'id': 'ab12', 's': '第三拍太早'}),
               activity('2026-12-27T01:00:05Z', {'t': 'report_note', 'id': 'ab12', 'k': '拍子'}),
               activity('2026-12-27T01:00:00Z', REPORT),
               activity('2026-12-27T02:00:00Z', REPORT | {'id': 'cd34', 'rev': None}),
               activity('2026-12-27T02:00:09Z', {'t': 'report_cancel', 'id': 'cd34'}),
               activity('2026-12-27T03:00:00Z', REPORT | {'id': 'ef56', 'rev': None, 'dirty': True})]
    found = tl.reports(entries)
    assert [r['id'] for r in found] == ['ab12', 'ef56']
    assert found[0]['notes'] == ['拍子', '第三拍太早']
    text = '\n'.join(tl.report_lines(found))
    assert '原曲＋吉他，80% 速度，Capo 4，4/4 ♩=94 從0，畫面 Bar 10–17，390×844' in text
    assert 'real_walk.py prepare --job d988f377 --revision 533e5cc8-0000-4000-8000-000000000000' in text
    assert '當時有還沒保存的修改' in text


def test_a_report_keeps_only_plain_ids_in_the_command_to_run():
    line = '\n'.join(tl.report_lines(tl.reports([activity('2026-12-27T01:00:00Z', REPORT | {'j': 'x; rm -rf /', 'rev': '$(id)'})])))
    assert 'prepare' not in line
