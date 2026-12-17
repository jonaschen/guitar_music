"""PBI-09-0: the server remembers each song's current working score, so every view and device opens the same one."""
import sqlite3

import pytest
from httpx import ASGITransport, AsyncClient

from app.api import app, get_revision_store
from app.services.revisions import RevisionStore
from tests.test_api import make_score


def score_for(job: str | None, title: str = "Saved Song", key: str = "analysis_source_job_id"):
    score = make_score()
    score.song.title = title
    if job is not None:
        score.provenance.parameters[key] = job
    return score


def test_saving_and_forking_point_the_song_at_its_newest_revision(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    assert store.current_revision("job-1") is None
    first = store.save(score_for("job-1", "v1"))
    assert store.current_revision("job-1") == first
    second = store.fork(first, score_for("job-1", "v2"))
    assert store.current_revision("job-1") == second
    store.save(score_for("job-1", "v2 autosaved"), second)
    assert store.current_revision("job-1") == second
    assert store.load(store.current_revision("job-1")).song.title == "v2 autosaved"
    store.save(score_for("job-2", "other song"))
    assert store.current_revision("job-1") == second


def test_candidate_source_wins_and_scores_without_a_song_are_not_tracked(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    score = score_for("job-1")
    score.provenance.parameters["candidate_source_job_id"] = "job-original"
    rid = store.save(score)
    assert store.current_revision("job-original") == rid
    assert store.current_revision("job-1") is None
    store.save(score_for(None))
    with sqlite3.connect(tmp_path / "revisions" / "guitarscribe.sqlite3") as db:
        assert db.execute("select count(*) from job_current_revisions").fetchone()[0] == 1


def test_the_pointer_table_appears_only_on_the_first_save_and_never_touches_saved_rows(tmp_path):
    """A release only restarts the service; opening the store must not change the database."""
    root = tmp_path / "revisions"
    old = RevisionStore(root)
    rid = old.save(score_for(None))
    with sqlite3.connect(root / "guitarscribe.sqlite3") as db:
        db.execute("drop table if exists job_current_revisions")
        before = db.execute("select id, score_id, payload, created_at from revisions").fetchall()
    reopened = RevisionStore(root)
    assert reopened.current_revision("job-1") is None
    with sqlite3.connect(root / "guitarscribe.sqlite3") as db:
        tables = {r[0] for r in db.execute("select name from sqlite_master where type='table'")}
        assert "job_current_revisions" not in tables
    newer = reopened.save(score_for("job-1"))
    with sqlite3.connect(root / "guitarscribe.sqlite3") as db:
        assert db.execute("select id, score_id, payload, created_at from revisions where id=?", (rid,)).fetchall() == before
    assert reopened.current_revision("job-1") == newer


@pytest.mark.asyncio
async def test_working_score_endpoint_returns_the_current_revision_or_404(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    app.dependency_overrides[get_revision_store] = lambda: store
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.get("/jobs/job-1/working-score")).status_code == 404
            rid = (await client.post("/revisions", json={"score": score_for("job-1", "phone edit").model_dump(mode="json")})).json()["revision_id"]
            body = (await client.get("/jobs/job-1/working-score")).json()
            assert body["revision_id"] == rid
            assert body["score"]["song"]["title"] == "phone edit"
    finally:
        app.dependency_overrides.pop(get_revision_store, None)
