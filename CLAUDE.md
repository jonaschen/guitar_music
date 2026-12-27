# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Working in the cloud? Read `AGENTS.md` first.** Its cloud rules take precedence: work on a new branch and open a PR; never push directly to `main`.

## Start here

`AGENTS.md` is the authoritative entry point and its rules apply in full. Before maintaining, developing or checking the cloud, read `guitarscribe/docs/MAINTENANCE_HANDOFF.md` (current deployed version, backup, data locations, release/rollback). Do not infer current state from chat history, old Roadmap checkboxes, root-level `GuitarScribe_*.md` consultant notes, or old tunnel URLs. Scrum backlog: `guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md`; latest worklog: `guitarscribe/docs/scrum/SESSION_WORKLOG_AND_HANDOFF_2026-12-12.md`. Project skills live in `skills/` (`guitarscribe-scrum-team`: Scrum/SOLID/strict TDD, user is Product Owner; `guitarscribe-autopilot`: read-only cloud status and ops). Docs are mostly in Traditional Chinese.

Read-only preflight (never wakes the VM):

```sh
git status --short && git log -6 --oneline
cat guitarscribe/infra/on_demand/deployment.json
python3 skills/guitarscribe-scrum-team/scripts/scrum_preflight.py --repo "$PWD"
python3 skills/guitarscribe-autopilot/scripts/cloud_status.py --repo "$PWD"
```

## Cloud sessions (`CLAUDE_CODE_REMOTE=true`, or home is `/home/antigravity`)

Read `guitarscribe/docs/CLOUD_DEVELOPMENT.md`. Develop and test only: push your own branch and open a PR, never deploy, wake or stop the VM. Skip `cloud_status.py` and `activity_timeline.py`; cloud credentials are absent by design, so do not ask for them. Report work as "not deployed".

## Hard rules (from AGENTS.md / handoff)

- The working tree always contains the user's private audio, screenshots, consultant notes and `.tsbuildinfo` changes. Never `git add .`, `git clean`, or `git reset --hard`; stage explicit files only. Never print or commit `guitarscribe/output/cloud-control/access.json`, SSH keys, tokens, or env dumps.
- Authoritative human-edited data is on the cloud VM at `/srv/guitarscribe/work`. Local `guitarscribe/output` is a stale independent copy; releases must be app-only and must never push local work or initial snapshots back.
- Product scope: song structure → lock a section → original / low-frequency listening → manual roots and chords → compare & reuse repeated sections → Capo. Automatic melody detection stays stopped and hidden — do not revive it; manual melody entry (jianpu, per bar, aligned to chords) is in scope since the PO decision of 2026-12-17 (`PBI-08`). Do not expand to a public multi-user platform. Original/low-frequency playback must not mix in synthesized chord sounds unless the theory reference is explicitly enabled.
- Strict TDD: reproduce a behaviour gap with a failing test first. Engineering tests are not evidence of musical accuracy or real-phone acceptance; never mark unverified items done.
- Deploys follow `guitarscribe/docs/APP_RELEASE_RUNBOOK.md`, done by a single owner with a fresh backup. Don't claim deployment/notification without current evidence. Never reset credentials or recreate cloud resources when access is missing — record the limitation.
- After each delivery, update the handoff/worklog with actual commit/deploy version, tests passed/skipped/failed, backup and rollback location, and next step.

## Commands

The Python with full deps is `$HOME/.cache/guitarscribe-runtime/bin/python`, locally and in cloud sessions (`guitarscribe/.venv` / `.tooling-venv` may lack FastAPI). `.github/workflows/ci.yml` defines the full environment (backend Python 3.11 in Docker, frontend Node 20, infra Python 3.12). The local host has 8 GiB RAM: there, don't run builds, the full backend suite and long browser tests concurrently.

```sh
PY=$HOME/.cache/guitarscribe-runtime/bin/python

# Backend (cd guitarscribe/backend) — pytest asyncio_mode=auto; markers: slow, e2e
$PY -m pytest tests -q
$PY -m pytest tests/test_jobs.py -q
$PY -m pytest tests/test_api.py::test_name -q        # single test
# CI-equivalent (cd guitarscribe):
docker build -t guitarscribe-backend-ci ./backend && docker run --rm \
  -v "$PWD/docs:/docs:ro" -v "$PWD/infra:/infra:ro" -v "$PWD/rhythm-patterns:/rhythm-patterns:ro" \
  -e GUITARSCRIBE_RHYTHM_PATTERNS_DIR=/rhythm-patterns guitarscribe-backend-ci pytest -q

# Frontend (cd guitarscribe/frontend) — React 18 + TS + Vite, Playwright E2E
npm ci && npm run build                     # tsc -b && vite build (type check = build)
npm run dev                                 # :5173, proxies /backend → GUITARSCRIBE_API_TARGET (default :8000)
GUITARSCRIBE_TEST_PYTHON=$PY npx playwright test --config playwright.ci.config.ts
GUITARSCRIBE_TEST_PYTHON=$PY npx playwright test --config playwright.ci.config.ts e2e/bar-timing.spec.ts -g "title"
npx playwright test --config playwright.webkit.config.ts
GUITARSCRIBE_TEST_PYTHON=$PY npx playwright test --config playwright.recovery.config.ts
GUITARSCRIBE_TEST_PYTHON=$PY GUITARSCRIBE_TEST_BROWSER=webkit npx playwright test --config playwright.learning.config.ts
# Many feature-scoped configs exist (playwright.<feature>[-fullstack].config.ts); opt-in soak: playwright.soak.config.ts with GUITARSCRIBE_SOAK_MS

# Cloud gateway / release tooling (cd guitarscribe/infra/on_demand, isolated env with requirements.txt + pytest pytest-asyncio)
python -m pytest -q -o asyncio_default_fixture_loop_scope=function
# Locally missing Hypercorn/google-api-core skips 4 tests — not a full pass; rely on remote CI.

# Local Docker stack (test config only, not the cloud release path), from guitarscribe/
docker compose -f compose.trial.yml up -d --build
```

Playwright CI config starts its own servers: `scripts/serve-ci-api.py` plus backend `scripts/serve_*_fixture.py` fixtures serving the built `dist` on ports 529x — so `npm run build` must precede E2E. Fixtures use synthetic audio and temp SQLite, never real songs.

## Architecture

- `guitarscribe/backend/app` — FastAPI. `web.py` wraps `api.py` (basic auth, static site, rate limit). `api.py` holds jobs/analysis/score routes and includes feature routers built by factories taking `get_job_service`: `song_structure_api`, `root_practice_api`, `chord_practice_api`, `learning_practice_api`, `studio_sync_api` (+ revision store). Route modules stay thin; logic is in `app/services/*` (same-named module per feature). Analysis: `core/pipeline.py` (`AnalysisPipeline`) orchestrates `analyzers/` (beats, chords, preprocessor, worker) run as background jobs via `services/jobs.py`. `cli.py` exposes `analyze`, `serve`, and evaluation commands (`evaluate`, `quality-report`, `quality-batch`, `chord-calibration`). `backend/scripts/` holds research/audit tools and E2E fixture servers.
- **Independent data layers**: `jobs.sqlite3` (+ per-job dirs in `work/jobs/<id>`), `song-structure.sqlite3`, `root-practice.sqlite3`, `chord-practice.sqlite3`, `learning-practice.sqlite3`, and lazily created `studio-sync.sqlite3`. Each has its own schema, source fingerprint (audio SHA + analysis fingerprint) and CAS version (save conflicts → 409). Changing one layer must never rewrite another layer's human data, and new analysis must not rebuild human drafts. Schema changes must be additive/backward compatible (releases verify existing rows unchanged; rollback keeps new tables).
- `guitarscribe/frontend/src` — single React app (`App.tsx` root). Each feature pairs a page/panel component with a `use<Feature>.ts` hook and pure helpers (e.g. `chordTheory.ts`, `studioHarmonyTiming.ts`). The feature→file map in `MAINTENANCE_HANDOFF.md` ("找到要修的程式") is the quickest locator.
- `guitarscribe/infra/on_demand` — personal GCP deployment: Cloud Run gateway (`gateway.py`, auth/CSRF, usage ledger, wake/stop of a single VM, streaming), `backup_work.py`, `prepare_release.py --app-only`, `apply_app_release.py`, `release_workspace.py` (read-only evidence), and `deployment.json` (current deployed version record — doc HEAD ≠ deployed app commit).
- `guitarscribe/contracts/song-score.schema.json` — SongScore contract shared by backend and frontend.
