import json
from pathlib import Path

import pytest

from check_chart import check, main

ROOT = Path(__file__).resolve().parent.parent
EXAMPLE = json.loads((ROOT / 'examples/example.json').read_text(encoding='utf-8'))
CASES = json.loads((ROOT / 'examples/cases.json').read_text(encoding='utf-8'))


def changed(case):
    return {**{k: v for k, v in EXAMPLE.items() if k not in case.get('remove', [])}, **case.get('set', {})}


def test_example_is_accepted(capsys):
    assert main(['check', str(ROOT / 'examples/example.json')]) == 0
    assert '共 12 小節' in capsys.readouterr().out


@pytest.mark.parametrize('case', CASES['accepted'], ids=lambda c: c['name'])
def test_accepted(case):
    assert check(changed(case)) == []


@pytest.mark.parametrize('case', CASES['rejected'], ids=lambda c: c['name'])
def test_rejected(case):
    assert check(changed(case))


def test_lyrics_are_refused():
    assert check({**EXAMPLE, 'lyrics': ['x']})


def test_a_broken_file_is_explained(tmp_path, capsys):
    (tmp_path / 'x.json').write_text('{', encoding='utf-8')
    assert main(['check', str(tmp_path / 'x.json')]) == 1
    assert 'JSON' in capsys.readouterr().out
