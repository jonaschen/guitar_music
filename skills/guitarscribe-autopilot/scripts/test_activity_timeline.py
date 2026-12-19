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
