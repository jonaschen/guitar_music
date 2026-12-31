#!/usr/bin/env python3
"""Check a song chart before it is given to GuitarScribe. Standard library only; reads the file, changes nothing.

    python3 check_chart.py chart.json
"""
import json
import re
import sys

CHORD = re.compile(r'(?:N\.C\.|[A-G][#b]?[a-zA-Z0-9+#b()°ø-]*(?:/[A-G][#b]?)?)')
MAX_BARS = 1000


def check(chart):
    """Problems in plain words; empty when GuitarScribe can read the chart."""
    if not isinstance(chart, dict) or chart.get('format') != 'guitarscribe-chart' or chart.get('version') != 1:
        return ['format 要是 "guitarscribe-chart"，version 要是 1']
    out = []
    if 'lyrics' in chart:
        out.append('不要放歌詞')
    meter = re.fullmatch(r'([1-9]|1[0-6])/(2|4|8|16)', str(chart.get('time_signature', '')))
    if not meter:
        out.append('time_signature 要像 "4/4"')
    if chart.get('chords_are', 'sounding') not in ('sounding', 'shape'):
        out.append('chords_are 只能是 "sounding" 或 "shape"')
    capo = chart.get('capo')
    if capo is not None and (type(capo) is not int or not 0 <= capo <= 11) or capo is None and chart.get('chords_are') == 'shape':
        out.append('capo 要是 0–11；chords_are 是 "shape" 時一定要填')
    bpm = chart.get('bpm')
    if bpm is not None and (isinstance(bpm, bool) or not isinstance(bpm, (int, float)) or not 20 <= bpm <= 400):
        out.append('bpm 要是 20–400 的數字，不知道就不要填')
    sources = chart.get('sources')
    if not isinstance(sources, list) or not sources or not all(isinstance(s, dict) and (s.get('title') or s.get('url')) for s in sources):
        out.append('sources 至少要有一個來源（title 或 url）')
    sections = chart.get('sections')
    if not isinstance(sections, list) or not sections:
        return out + ['sections 至少要有一段']
    beats = int(meter[1]) if meter else 4
    total, sounding = 0, False
    for number, section in enumerate(sections, 1):
        if not isinstance(section, dict) or not isinstance(section.get('label'), str) or not isinstance(section.get('bars'), list) or not section['bars']:
            out.append(f'第 {number} 段要有 label 和 bars')
            continue
        repeat = section.get('repeat', 1)
        if type(repeat) is not int or not 1 <= repeat <= 32:
            out.append(f'「{section["label"]}」的 repeat 要是 1–32')
            repeat = 1
        total += len(section['bars']) * repeat
        for index, bar in enumerate(section['bars'], 1):
            where = f'「{section["label"]}」第 {index} 小節'
            tokens = bar.split() if isinstance(bar, str) else []
            if not tokens:
                out.append(where + '是空的')
            elif tokens == ['%']:
                if not sounding:
                    out.append(where + '前面沒有可以重複的小節')
            elif beats % len(tokens) and len(tokens) != 2 * beats:
                out.append(f'{where}有 {len(tokens)} 格，分不進 {beats} 拍；請每拍寫一格，延續用 "."')
            else:
                bad = [t for t in tokens if t != '.' and not (len(t) <= 64 and CHORD.fullmatch(t))]
                if bad:
                    out.append(f'{where}看不懂：{" ".join(bad)}')
                elif tokens[0] == '.' and not sounding:
                    out.append(where + '前面沒有可以延續的和弦')
                sounding = True
    if total > MAX_BARS:
        out.append(f'超過 {MAX_BARS} 小節')
    return out


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    try:
        with open(argv[1], encoding='utf-8') as handle:
            chart = json.load(handle)
    except (OSError, ValueError) as error:
        print(f'讀不到或不是 JSON：{error}')
        return 1
    problems = check(chart)
    for problem in problems:
        print('✗ ' + problem)
    if problems:
        return 1
    for section in chart['sections']:
        mark = '（不確定）' if section.get('unsure') else ''
        print(f'{section["label"]} ×{section.get("repeat", 1)}{mark}: | ' + ' | '.join(section['bars']) + ' |')
    print(f'✓ 共 {sum(len(s["bars"]) * s.get("repeat", 1) for s in chart["sections"])} 小節，可以匯入 GuitarScribe')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
