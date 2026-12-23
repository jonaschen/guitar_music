#!/usr/bin/env python3
"""Read the owner's practice activity from the cloud gateway's request log, as a timeline.

Read-only: one `gcloud logging read` of the Cloud Run service named in
guitarscribe/infra/on_demand/deployment.json. Never wakes, stops or deploys.
Activity events come from the app's GET /backend/api/v1/activity?ev=<json>
(what was edited and how it ended); other requests are reduced to the few that
show intent (saves on other pages, wake/stop) and to failures.

Examples:
  activity_timeline.py --repo "$PWD" --since 2026-12-19T12:00:00Z --until 2026-12-19T14:00:00Z
  activity_timeline.py --repo "$PWD" --hours 6
"""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qs, urlparse

TAIPEI = timezone(timedelta(hours=8))
MODES = {'source': '原曲', 'mix': '原曲＋吉他', 'guitar': '吉他', 'editor': '編輯器',
         'around': '原曲，連前後', 'tune': '簡譜', 'tune+source': '簡譜＋原曲'}
OTHER_SAVES = [
    (re.compile(r'^PUT /backend/api/v1/jobs/[^/]+/root-practice$'), '根音頁保存'),
    (re.compile(r'^PUT /backend/api/v1/jobs/[^/]+/chord-practice$'), '選段和弦保存'),
    (re.compile(r'^PUT /backend/api/v1/jobs/[^/]+/song-structure$'), '歌曲結構保存'),
    (re.compile(r'^PUT /backend/api/v1/jobs/[^/]+/lyric-worksheet$'), '歌詞工作頁保存'),
    (re.compile(r'^POST /backend/studio-sync'), '頻譜工作室套用'),
    (re.compile(r'^POST /backend/scores/audition-playback$'), '試聽'),
    (re.compile(r'^POST /cloud/wake$'), '啟動主機'),
    (re.compile(r'^POST /cloud/stop$'), '備份並休息'),
]
RAW_ONLY = [  # Shown only when the window has no activity events (older app versions).
    (re.compile(r'^POST /backend/revisions$'), '保存工作譜'),
    (re.compile(r'^POST /backend/scores/playback/manifest$'), '播放（準備聲音）'),
]
IGNORED_FAILURES = {('GET', '/')}  # The login challenge (401) before the browser sends credentials.


def _local(ts):
    return datetime.fromisoformat(ts.replace('Z', '+00:00')).astimezone(TAIPEI).strftime('%H:%M:%S')


def _generic(path):
    path = re.sub(r'/api/v1/jobs/[^/]+', '/api/v1/jobs/<id>', path)
    return re.sub(r'/revisions/[^/]+', '/revisions/<id>', path)


def describe(event):
    kind = event.get('t')
    if kind == 'open':
        return f"開啟歌曲 {event.get('j', '?')}（{event.get('page', '?')}）"
    if kind in ('edit', 'undo', 'redo'):
        return {'edit': '修改', 'undo': '復原', 'redo': '重做'}[kind] + '：' + str(event.get('s', ''))
    if kind == 'save':
        result = event.get('r')
        return '保存 ✓' if result == 'ok' else '保存（較舊版本）' if result == 'ok_older' else f"保存失敗：{event.get('m', '')}"
    if kind == 'play':
        loop = '，循環' if event.get('loop') else ''
        speed = f"，{float(event['sp']) * 100:.0f}% 速度" if event.get('sp') else ''
        return f"播放（{MODES.get(event.get('m'), event.get('m'))}，從 {float(event.get('from', 0)):.1f} 秒{loop}{speed}）"
    if kind == 'stop':
        return '暫停'
    if kind == 'error':
        return '畫面提示：' + str(event.get('m', ''))
    rest = {k: v for k, v in event.items() if k not in ('t', 'sid', 'j')}
    return f"{kind} {json.dumps(rest, ensure_ascii=False)}" if rest else str(kind)


def timeline(entries):
    rows = []
    for item in entries:
        request = item.get('httpRequest')
        if not request or not item.get('timestamp'):
            continue
        url = urlparse(request.get('requestUrl', ''))
        method, status = request.get('requestMethod', ''), int(request.get('status') or 0)
        rows.append((item['timestamp'], method, url, status))
    rows.sort(key=lambda row: row[0])
    has_activity = any(url.path == '/backend/api/v1/activity' for _, _, url, _ in rows)
    lines, tabs = [], {}
    for ts, method, url, status in rows:
        key = f'{method} {url.path}'
        text = None
        if url.path == '/backend/api/v1/activity':
            try:
                event = json.loads(parse_qs(url.query)['ev'][0])
                if not isinstance(event, dict):
                    raise ValueError
                text = describe(event)
                sid = event.get('sid')
                if sid:
                    tabs.setdefault(sid, len(tabs) + 1)
                    if len(tabs) > 1:
                        text = f'[分頁{tabs[sid]}] ' + text
            except (KeyError, IndexError, ValueError, TypeError):
                text = '無法解讀的操作紀錄'
        elif status >= 400 and (method, url.path) not in IGNORED_FAILURES:
            text = f'失敗 {method} {_generic(url.path)} → {status}'
        else:
            for pattern, label in OTHER_SAVES + ([] if has_activity else RAW_ONLY):
                if pattern.search(key):
                    text = label
                    break
        if text:
            lines.append(f'{_local(ts)}  {text}')
    return lines


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--repo', type=Path, default=Path.cwd())
    parser.add_argument('--since', help='UTC ISO time, e.g. 2026-12-19T12:00:00Z')
    parser.add_argument('--until', help='UTC ISO time (default: now)')
    parser.add_argument('--hours', type=float, default=12, help='window size when --since is omitted')
    parser.add_argument('--limit', type=int, default=5000)
    args = parser.parse_args(argv)
    config = json.loads((args.repo / 'guitarscribe/infra/on_demand/deployment.json').read_text())
    now = datetime.now(timezone.utc)
    since = args.since or (now - timedelta(hours=args.hours)).strftime('%Y-%m-%dT%H:%M:%SZ')
    until = args.until or now.strftime('%Y-%m-%dT%H:%M:%SZ')
    query = (f'resource.type="cloud_run_revision" AND resource.labels.service_name="{config["service"]}" '
             f'AND httpRequest.requestUrl:* AND timestamp>="{since}" AND timestamp<="{until}"')
    result = subprocess.run(['gcloud', 'logging', 'read', query, '--project', config['project_id'],
                             '--limit', str(args.limit), '--format=json'],
                            capture_output=True, text=True, timeout=180)
    if result.returncode:
        print('無法讀取雲端日誌；請另外確認本機 gcloud 登入與權限。')
        return 1
    lines = timeline(json.loads(result.stdout or '[]'))
    print(f'練習紀錄（台北時間）{since} → {until}，共 {len(lines)} 筆')
    print('\n'.join(lines) if lines else '（這段時間沒有操作紀錄）')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
