"""The repository is public: keep personal machine paths and private entry addresses out of it."""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]

# Frozen research records. Other records hold their SHA-256, so editing them would break the evidence.
FROZEN = (
    'guitarscribe/docs/evaluation/',
    'guitarscribe/docs/diagnostics/',
    'guitarscribe/backend/scripts/benchmark_mirex_mixed.py',
    'guitarscribe/backend/scripts/observe_chord_decoder.py',
    'guitarscribe/backend/scripts/run_chord_bass_ablation.py',
    'guitarscribe/backend/scripts/run_chord_stem_ablation.py',
    'guitarscribe/backend/scripts/run_ismir2019_candidate.py',
)
HOME_PATH = re.compile(r'/(?:home|Users)/(?!(?:user|antigravity|runner|pwuser)\b)[a-z][\w-]*/')
TUNNEL = re.compile(r'https://(?:[a-z]+(?:-[a-z]+){2,}\.ngrok-free\.(?:dev|app)|[a-z]+(?:-[a-z]+){3}\.trycloudflare\.com)')
STUDIO = re.compile(r'guitarscribe-\d{6,}\.[a-z0-9-]+\.run\.app')


def tracked_text():
    names = subprocess.run(['git', 'ls-files', '-z'], cwd=ROOT, capture_output=True, check=True).stdout.decode()
    for name in filter(None, names.split('\0')):
        data = (ROOT / name).read_bytes() if (ROOT / name).is_file() else b'\0'
        if b'\0' not in data:
            yield name, data.decode('utf-8', 'replace')


def offenders(pattern, wanted=lambda name: True):
    return [name for name, text in tracked_text() if wanted(name) and pattern.search(text)]


def test_no_personal_home_paths():
    assert offenders(HOME_PATH, lambda name: not name.startswith(FROZEN)) == []


def test_no_temporary_tunnel_addresses():
    assert offenders(TUNNEL) == []


def test_documents_do_not_print_the_personal_studio_address():
    assert offenders(STUDIO, lambda name: name.endswith('.md')) == []
