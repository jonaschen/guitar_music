"""PBI-09a: bar lyrics and jianpu live in the working score by bar number (PO 2026-12-18)."""
import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from app.api import app, get_revision_store
from app.models.score import SongScore
from app.services.revisions import RevisionStore
from tests.test_api import make_score

NOTES = [{"bar": 0, "lyric": "", "notation": "5 6"}, {"bar": 2, "lyric": "小手拉大手", "notation": "5 6 1' -", "from_line": "kept"}]


def test_bar_notes_are_kept_when_a_score_is_saved_and_read_back(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    score = SongScore.model_validate({**make_score().model_dump(mode="json"), "bar_notes": NOTES})
    rid = store.save(score)
    loaded = store.load(rid).model_dump(mode="json", exclude_none=True)
    assert loaded["bar_notes"] == NOTES


def test_older_scores_without_bar_notes_still_load_unchanged():
    old = make_score().model_dump(mode="json")
    old.pop("bar_notes", None)
    assert SongScore.model_validate(old).bar_notes is None


@pytest.mark.parametrize("bad", [
    [{"bar": -1, "lyric": "x", "notation": ""}],
    [{"bar": 1, "lyric": "x", "notation": ""}, {"bar": 1, "lyric": "y", "notation": ""}],
    [{"bar": 1, "lyric": "x" * 2001, "notation": ""}],
    [{"bar": 1, "lyric": "x", "notation": "", "extra": 1}],
])
def test_bad_bar_notes_are_refused(bad):
    with pytest.raises(ValidationError):
        SongScore.model_validate({**make_score().model_dump(mode="json"), "bar_notes": bad})


@pytest.mark.asyncio
async def test_the_working_score_endpoint_returns_bar_notes(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    app.dependency_overrides[get_revision_store] = lambda: store
    try:
        score = make_score()
        score.provenance.parameters["analysis_source_job_id"] = "job-1"
        body = {**score.model_dump(mode="json"), "bar_notes": NOTES}
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.post("/revisions", json={"score": body})).status_code in (200, 201)
            got = (await client.get("/jobs/job-1/working-score")).json()["score"]["bar_notes"]
            assert [{k: v for k, v in n.items() if v is not None} for n in got] == NOTES
    finally:
        app.dependency_overrides.pop(get_revision_store, None)


SECTIONS = [{"id": "s0", "label": "intro", "display_label": "前奏", "from_bar": 0, "snap_seconds": 0.0},
            {"id": "s1", "label": "chorus", "display_label": "副歌", "from_bar": 5, "snap_seconds": -0.12}]


def test_bar_numbered_sections_are_kept_with_where_they_came_from(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    score = SongScore.model_validate({**make_score().model_dump(mode="json"), "sections": SECTIONS, "sections_from": {"structure_version": 7}})
    loaded = store.load(store.save(score)).model_dump(mode="json", exclude_none=True)
    assert loaded["sections"] == SECTIONS and loaded["sections_from"] == {"structure_version": 7}
    assert SongScore.model_validate(make_score().model_dump(mode="json")).sections is None


@pytest.mark.parametrize("bad", [
    [SECTIONS[1], SECTIONS[0]],
    [SECTIONS[0], {**SECTIONS[1], "from_bar": 0}],
    [{**SECTIONS[0], "display_label": ""}],
    [{**SECTIONS[0], "extra": True}],
])
def test_sections_must_rise_bar_by_bar(bad):
    with pytest.raises(ValidationError):
        SongScore.model_validate({**make_score().model_dump(mode="json"), "sections": bad})


ROOTS = [{"id": "grid-1", "start": 2.0, "end": 4.0, "root": 4, "status": "confirmed", "original_root": 4},
         {"id": "grid-2", "start": 4.0, "end": 5.0, "root": None, "status": "unsure", "original_root": 7}]


def test_root_decisions_are_kept_in_seconds_with_their_source_version(tmp_path):
    store = RevisionStore(tmp_path / "revisions")
    score = SongScore.model_validate({**make_score().model_dump(mode="json"), "roots": ROOTS, "roots_from": {"root_version": 9}})
    loaded = store.load(store.save(score)).model_dump(mode="json", exclude_none=True)
    assert loaded["roots_from"] == {"root_version": 9}
    assert [{k: v for k, v in r.items() if v is not None} for r in loaded["roots"]] == [{k: v for k, v in r.items() if v is not None} for r in ROOTS]
    assert SongScore.model_validate(make_score().model_dump(mode="json")).roots is None


@pytest.mark.parametrize("bad", [
    [ROOTS[1], ROOTS[0]],
    [ROOTS[0], {**ROOTS[1], "start": 3.5}],
    [{**ROOTS[0], "root": None}],
    [{**ROOTS[1], "root": 2}],
    [{**ROOTS[0], "root": 12}],
    [{**ROOTS[0], "end": 2.0}],
])
def test_root_decisions_must_be_ordered_and_consistent(bad):
    with pytest.raises(ValidationError):
        SongScore.model_validate({**make_score().model_dump(mode="json"), "roots": bad})


def test_section_ids_accept_everything_the_structure_layer_allows():
    # Merged sections on the structure page get ids like "section-1+section-2" (up to 160 characters).
    merged = [{**SECTIONS[0], "id": "section-1+section-2"}, {**SECTIONS[1], "id": "s" * 160}]
    score = SongScore.model_validate({**make_score().model_dump(mode="json"), "sections": merged})
    assert [s.id for s in score.sections] == ["section-1+section-2", "s" * 160]
