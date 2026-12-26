#!/bin/bash
# Install the project's packages in a cloud session. Claude Code runs it as a SessionStart hook;
# .agents/environment.json runs it for Antigravity. Does nothing on a personal computer. Skips whatever is already up to date.
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
set -uo pipefail
ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}/guitarscribe"
VENVS="$HOME/.cache"; LOGS="$(mktemp -d)"

# install <name> <directory for the stamp> <files that decide the version> -- <command>
install() {
  local name=$1 dir=$2 files=() want; shift 2
  while [ "$1" != "--" ]; do files+=("$1"); shift; done; shift
  want=$(cat "${files[@]}" "$0" | sha256sum)
  if [ "$(cat "$dir/.guitarscribe-stamp" 2>/dev/null)" = "$want" ]; then echo "$name: ready"; return 0; fi
  if "$@" >"$LOGS/$name.log" 2>&1; then echo "$want" >"$dir/.guitarscribe-stamp"; echo "$name: installed"
  else echo "$name: FAILED"; tail -15 "$LOGS/$name.log"; return 1; fi
}
backend() { uv venv -q --allow-existing --python 3.11 "$VENVS/guitarscribe-runtime" &&
  uv pip install -q --python "$VENVS/guitarscribe-runtime/bin/python" -e "$ROOT/backend[dev,melody,quality]"; }
gateway() { uv venv -q --allow-existing --python 3.12 "$VENVS/guitarscribe-gateway" &&
  uv pip install -q --python "$VENVS/guitarscribe-gateway/bin/python" -r "$ROOT/infra/on_demand/requirements.txt" pytest pytest-asyncio; }
frontend() { cd "$ROOT/frontend" && npm ci --no-audit --no-fund; }

install backend "$VENVS/guitarscribe-runtime" "$ROOT/backend/pyproject.toml" -- backend & a=$!
install gateway "$VENVS/guitarscribe-gateway" "$ROOT/infra/on_demand/requirements.txt" -- gateway & b=$!
install frontend "$ROOT/frontend/node_modules" "$ROOT/frontend/package-lock.json" -- frontend & c=$!
wait $a; wait $b; wait $c
# Always let the session start; the lines above tell the agent what is missing.
exit 0
