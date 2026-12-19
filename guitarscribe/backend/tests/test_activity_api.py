import json
import logging

import pytest
from httpx import ASGITransport, AsyncClient

from app.api import app


async def get(params):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        return await client.get("/api/v1/activity", params=params)


@pytest.mark.asyncio
async def test_activity_event_is_accepted_and_logged_as_one_compact_line(caplog):
    event = {"t": "score_change", "p": "chords", "a": "rename", "s": "Bar 12 C→Am", "r": "ok"}
    with caplog.at_level(logging.INFO, logger="guitarscribe.activity"):
        response = await get({"ev": json.dumps(event, ensure_ascii=False)})
    assert response.status_code == 204
    assert response.headers["cache-control"] == "no-store"
    lines = [r.getMessage() for r in caplog.records if r.name == "guitarscribe.activity"]
    assert len(lines) == 1 and lines[0].startswith("user_activity ")
    assert json.loads(lines[0].removeprefix("user_activity ")) == event


@pytest.mark.asyncio
@pytest.mark.parametrize("ev", ["not json", "[1]", json.dumps({"p": "x"}), json.dumps({"t": "x" * 41}), json.dumps({"t": "a", "s": "x" * 2000})])
async def test_activity_rejects_malformed_or_oversized_events(ev, caplog):
    with caplog.at_level(logging.INFO, logger="guitarscribe.activity"):
        response = await get({"ev": ev})
    assert response.status_code == 422
    assert not [r for r in caplog.records if r.name == "guitarscribe.activity"]
