#!/usr/bin/env python3
"""Read-only Scrum Sprint preflight and safety gate inspector for GuitarScribe.

Follows Single-Responsibility separation:
- GitInspector: reads HEAD, staged files, and workspace modification counts without mutating git state.
- SafetyGate: checks staged paths against forbidden secret/private-work patterns without reading secret contents.
- DeploymentReader: reads declared cloud app version from deployment.json.
- ScrumArtifactInspector: verifies handoff and Scrum backlog availability plus local test runtime presence.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from typing import Any


FORBIDDEN_STAGED_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"(^|/)access\.json$"),
    re.compile(r"(^|/)\.env$"),
    re.compile(r"(^|/)friends\.htpasswd$"),
    re.compile(r"^guitarscribe/output/"),
    re.compile(r"^guitarscribe/frontend/public/listening/"),
    re.compile(r"(^|/)ssh($|_|\.pem$|\.key$)"),
    re.compile(r"\.(mp3|wav|flac|m4a|ogg)$", re.IGNORECASE),
)

DEFAULT_RUNTIME_PYTHON = Path("/home/jonas/.cache/guitarscribe-runtime/bin/python")
SCRUM_BACKLOG_RELPATH = "guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md"
HANDOFF_RELPATH = "guitarscribe/docs/MAINTENANCE_HANDOFF.md"
DEPLOYMENT_RELPATH = "guitarscribe/infra/on_demand/deployment.json"


def _run_git(repo: Path, args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=repo,
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )


def inspect_git(repo: Path) -> dict[str, Any]:
    head_proc = _run_git(repo, ["rev-parse", "HEAD"])
    if head_proc.returncode != 0:
        return {
            "is_repo": False,
            "head": None,
            "branch": None,
            "staged_files": [],
            "modified_tracked_count": 0,
            "untracked_count": 0,
        }

    branch_proc = _run_git(repo, ["rev-parse", "--abbrev-ref", "HEAD"])
    staged_proc = _run_git(repo, ["diff", "--cached", "--name-only"])
    status_proc = _run_git(repo, ["status", "--porcelain"])

    staged_files = [line.strip() for line in staged_proc.stdout.splitlines() if line.strip()]
    modified_tracked = 0
    untracked = 0
    for line in status_proc.stdout.splitlines():
        if not line:
            continue
        if line.startswith("??"):
            untracked += 1
        elif len(line) >= 2 and line[1] != " ":
            modified_tracked += 1

    return {
        "is_repo": True,
        "head": head_proc.stdout.strip(),
        "branch": branch_proc.stdout.strip() if branch_proc.returncode == 0 else None,
        "staged_files": staged_files,
        "modified_tracked_count": modified_tracked,
        "untracked_count": untracked,
    }


def evaluate_safety_gate(staged_files: list[str]) -> dict[str, Any]:
    forbidden = [
        path
        for path in staged_files
        if any(pattern.search(path) for pattern in FORBIDDEN_STAGED_PATTERNS)
    ]
    return {
        "staged_secret_gate_passed": len(forbidden) == 0,
        "forbidden_staged_files": forbidden,
    }


def inspect_deployment(repo: Path) -> dict[str, Any]:
    deploy_path = repo / DEPLOYMENT_RELPATH
    if not deploy_path.is_file():
        return {"available": False}
    data = json.loads(deploy_path.read_text(encoding="utf-8"))
    return {
        "available": True,
        "project_id": data.get("project_id"),
        "url": data.get("url"),
        "app_release": data.get("app_release"),
        "app_commit": data.get("app_commit"),
        "previous_app_release": data.get("previous_app_release"),
        "keep_songs": data.get("keep_songs"),
    }


def inspect_scrum_and_runtime(repo: Path) -> dict[str, Any]:
    backlog_path = repo / SCRUM_BACKLOG_RELPATH
    handoff_path = repo / HANDOFF_RELPATH
    return {
        "handoff_exists": handoff_path.is_file(),
        "handoff_path": HANDOFF_RELPATH,
        "backlog_exists": backlog_path.is_file(),
        "backlog_path": SCRUM_BACKLOG_RELPATH,
        "test_python_available": DEFAULT_RUNTIME_PYTHON.is_file(),
        "test_python_path": str(DEFAULT_RUNTIME_PYTHON),
    }


def inspect_workspace(repo: Path) -> dict[str, Any]:
    resolved = Path(repo).resolve()
    git_info = inspect_git(resolved)
    safety_info = evaluate_safety_gate(git_info["staged_files"])
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "repo": str(resolved),
        "git": git_info,
        "safety": safety_info,
        "deployment": inspect_deployment(resolved),
        "scrum": inspect_scrum_and_runtime(resolved),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--repo",
        type=Path,
        default=Path(__file__).resolve().parents[3],
        help="Path to GuitarScribe git root",
    )
    parser.add_argument(
        "--require-safe-stage",
        action="store_true",
        help="Exit non-zero if forbidden files (credentials, private output, audio) are staged",
    )
    args = parser.parse_args()
    report = inspect_workspace(args.repo)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if args.require_safe_stage and not report["safety"]["staged_secret_gate_passed"]:
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
