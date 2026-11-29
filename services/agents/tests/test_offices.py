"""Offices: queue status (officer toggle, persistence, expiry) and Google Places enrichment."""

from __future__ import annotations

import datetime as dt
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from govnav_agents import paths
from govnav_agents.agents.deps import build_deps
from govnav_agents.api.main import create_app
from govnav_agents.api.officer import ACCESS_CODE_NAME
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.offices.places import FIELD_MASK, PlacesClient, parse_place
from govnav_agents.offices.queue import QueueBook, busy_expires_at, effective_status
from govnav_agents.runtime import JsonDocStore
from govnav_agents.schemas import QueueStatus
from govnav_agents.settings import Settings

PLACE_ID = "ChIJtestPlaceId_0123"
OFFICER = {"x-officer-token": "code-123"}


def _lt(en: str, si: str, ta: str) -> dict[str, str]:
    return {"en": en, "si": si, "ta": ta}


def _office(oid: str, otype: str, handles: list[str], **over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "id": oid,
        "type": otype,
        "name": _lt("Kuruwita Divisional Secretariat", "කුරුවිට ප්‍රාදේශීය ලේකම් කාර්යාලය", "குருவிட்ட பிரதேச செயலகம்"),
        "address": _lt("Main road, Kuruwita", "ප්‍රධාන මාර්ගය, කුරුවිට", "பிரதான வீதி, குருவிட்ட"),
        "location": {"lat": 6.7803, "lng": 80.364},
        "phone": "+94 45 2262238",
        "hours": [{"days": [0, 1, 2, 3, 4], "open": "08:30", "close": "16:15"}],
        "handles": handles,
        "adminArea": {"province": "Sabaragamuwa", "district": "Ratnapura", "dsDivision": "Kuruwita"},
        "sources": [
            {"id": "office-src", "title": "DS website", "kind": "website", "retrievedAt": "2026-11-24"}
        ],
        "verification": {
            "status": "approved",
            "sourceRef": "office-src",
            "verifiedBy": "Test Officer",
            "verifiedAt": "2026-11-24",
            "demoData": True,
        },
    }
    base.update(over)
    return base


@pytest.fixture
def office_data(data_dir: Path, tmp_path: Path) -> Path:
    """The shared synthetic procedures plus two offices, in a per-test copy."""
    root = tmp_path / "data"
    (root / "procedures").mkdir(parents=True)
    for p in (data_dir / "procedures").glob("*.json"):
        (root / "procedures" / p.name).write_bytes(p.read_bytes())
    (root / "offices").mkdir()
    offices = [
        _office("ds-kuruwita", "DS", ["income-certificate"], placeId=PLACE_ID),
        _office("rgd-ratnapura", "RGD", ["birth-certificate-copy"], location={"lat": 6.7079, "lng": 80.3808}),
    ]
    for o in offices:
        (root / "offices" / f"{o['id']}.json").write_text(json.dumps(o, ensure_ascii=False), encoding="utf-8")
    return root


@pytest.fixture
def runtime_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    folder = tmp_path / "runtime"
    monkeypatch.setattr(paths, "RUNTIME_DIR", folder)
    return folder


def _client(data: Path, **env: Any) -> Iterator[TestClient]:
    deps = build_deps(Settings(GOVNAV_LLM_MODE="offline", **env), LocalKnowledgeBase(data))
    with TestClient(create_app(deps)) as client:
        yield client


@pytest.fixture
def client(office_data: Path, runtime_dir: Path) -> Iterator[TestClient]:
    yield from _client(office_data, GOVNAV_OFFICER_TOKEN="code-123")


# -- public reads ------------------------------------------------------------------


def test_list_and_filter_offices(client: TestClient) -> None:
    body = client.get("/v1/offices").json()
    assert body["count"] == 2
    assert {o["id"] for o in body["items"]} == {"ds-kuruwita", "rgd-ratnapura"}
    assert all(o["queueStatus"] == "normal" for o in body["items"])
    assert "distanceKm" not in body["items"][0]  # distance is computed in the browser
    only = client.get("/v1/offices", params={"procedureId": "birth-certificate-copy"}).json()
    assert [o["id"] for o in only["items"]] == ["rgd-ratnapura"]
    typed = client.get("/v1/offices", params={"type": "DS"}).json()
    assert [o["id"] for o in typed["items"]] == ["ds-kuruwita"]


def test_unknown_office_is_404(client: TestClient) -> None:
    assert client.get("/v1/offices/no-such-office").status_code == 404
    assert client.get("/v1/offices/Bad..Id").status_code == 422


def test_detail_without_maps_key_has_no_places(client: TestClient) -> None:
    body = client.get("/v1/offices/ds-kuruwita").json()
    assert body["id"] == "ds-kuruwita"
    assert "places" not in body


# -- queue status ------------------------------------------------------------------


def test_queue_requires_officer(client: TestClient) -> None:
    r = client.put("/v1/officer/offices/ds-kuruwita/queue", json={"status": "busy"})
    assert r.status_code == 401
    r = client.put(
        "/v1/officer/offices/ds-kuruwita/queue", json={"status": "busy"}, headers={"x-officer-token": "nope"}
    )
    assert r.status_code == 401


def test_queue_forbidden_when_console_disabled(office_data: Path, runtime_dir: Path) -> None:
    for c in _client(office_data):  # no officer sign-in configured at all
        r = c.put("/v1/officer/offices/ds-kuruwita/queue", json={"status": "busy"}, headers=OFFICER)
        assert r.status_code == 403


def test_queue_validates_body_and_office(client: TestClient) -> None:
    url = "/v1/officer/offices/ds-kuruwita/queue"
    assert client.put(url, json={"status": "chaos"}, headers=OFFICER).status_code == 422
    assert client.put(url, json={"status": "busy", "extra": 1}, headers=OFFICER).status_code == 422
    r = client.put("/v1/officer/offices/no-such-office/queue", json={"status": "busy"}, headers=OFFICER)
    assert r.status_code == 404


def test_queue_update_persists_and_reloads(
    client: TestClient, office_data: Path, runtime_dir: Path, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level("INFO", logger="govnav_agents.offices.queue"):
        r = client.put("/v1/officer/offices/ds-kuruwita/queue", json={"status": "busy"}, headers=OFFICER)
    assert r.status_code == 200
    body = r.json()
    assert body["id"] == "ds-kuruwita"
    assert body["queueStatus"] == "busy"
    updated = dt.datetime.fromisoformat(body["queueUpdatedAt"])
    assert updated.utcoffset() == dt.timedelta(0)
    assert client.get("/v1/offices/ds-kuruwita").json()["queueStatus"] == "busy"

    stored = json.loads((runtime_dir / "queue" / "ds-kuruwita.json").read_text(encoding="utf-8"))
    assert stored["status"] == "busy"
    assert stored["by"] == ACCESS_CODE_NAME
    assert stored["officeId"] == "ds-kuruwita"
    # The log line names the office and status only.
    assert any("ds-kuruwita" in m and "busy" in m for m in caplog.messages)
    assert not any(ACCESS_CODE_NAME in m for m in caplog.messages)

    # A fresh process (new KB, new app) picks the status back up.
    for fresh in _client(office_data, GOVNAV_OFFICER_TOKEN="code-123"):
        assert fresh.get("/v1/offices/ds-kuruwita").json()["queueStatus"] == "busy"
        r = fresh.put("/v1/officer/offices/ds-kuruwita/queue", json={"status": "normal"}, headers=OFFICER)
        assert r.json()["queueStatus"] == "normal"
    for again in _client(office_data):
        assert again.get("/v1/offices/ds-kuruwita").json()["queueStatus"] == "normal"


def test_reload_skips_bad_and_unknown_records(office_data: Path, tmp_path: Path) -> None:
    store = JsonDocStore(tmp_path / "queue")
    store.put(
        "gone-office",
        {"officeId": "gone-office", "status": "busy", "updatedAt": "2026-11-25T03:00:00Z", "by": "x"},
    )
    store.put("ds-kuruwita", {"officeId": "ds-kuruwita", "status": "loud"})
    store.put(
        "rgd-ratnapura",
        {"officeId": "rgd-ratnapura", "status": "busy", "updatedAt": "2026-11-25T03:00:00Z", "by": "x"},
    )
    kb = LocalKnowledgeBase(office_data)
    book = QueueBook(kb, store, clock=lambda: dt.datetime(2026, 11, 25, 6, 0, tzinfo=dt.UTC))
    assert book.load() == 1
    rgd = kb.get_office("rgd-ratnapura")
    assert rgd is not None
    assert book.view(rgd).queue_status is QueueStatus.BUSY
    ds = kb.get_office("ds-kuruwita")
    assert ds is not None
    assert ds.queue_status is QueueStatus.NORMAL


def test_reload_skips_corrupt_files_and_keeps_the_rest(office_data: Path, tmp_path: Path) -> None:
    folder = tmp_path / "queue"
    store = JsonDocStore(folder)
    store.put(
        "rgd-ratnapura",
        {"officeId": "rgd-ratnapura", "status": "busy", "updatedAt": "2026-11-25T03:00:00Z", "by": "x"},
    )
    # Sorted before the good record, so a crash here would also hide it.
    (folder / "ds-kuruwita.json").write_text('{"officeId": "ds-kur', encoding="utf-8")
    (folder / "bad-bytes.json").write_bytes(b"\xff\xfe\x00not utf-8")
    (folder / "Not A Slug.json").write_text("{}", encoding="utf-8")
    kb = LocalKnowledgeBase(office_data)
    book = QueueBook(kb, store, clock=lambda: dt.datetime(2026, 11, 25, 6, 0, tzinfo=dt.UTC))
    assert book.load() == 1
    rgd = kb.get_office("rgd-ratnapura")
    assert rgd is not None
    assert book.view(rgd).queue_status is QueueStatus.BUSY


def test_reload_with_no_queue_folder_applies_nothing(office_data: Path, tmp_path: Path) -> None:
    book = QueueBook(LocalKnowledgeBase(office_data), JsonDocStore(tmp_path / "missing"))
    assert book.load() == 0


# -- busy expiry at the end of the Sri Lanka day -------------------------------------


def test_busy_expires_at_sri_lanka_midnight() -> None:
    # 2026-11-25 10:00 in Colombo (04:30 UTC) -> expires 2026-11-26 00:00 Colombo = 2026-11-25 18:30 UTC.
    set_at = dt.datetime(2026, 11, 25, 4, 30, tzinfo=dt.UTC)
    assert busy_expires_at(set_at) == dt.datetime(2026, 11, 25, 18, 30, tzinfo=dt.UTC)
    # 20:00 UTC is already 01:30 the next day in Colombo, so it lasts until the following midnight.
    late = dt.datetime(2026, 11, 25, 20, 0, tzinfo=dt.UTC)
    assert busy_expires_at(late) == dt.datetime(2026, 11, 26, 18, 30, tzinfo=dt.UTC)

    busy = QueueStatus.BUSY
    assert effective_status(busy, set_at, dt.datetime(2026, 11, 25, 18, 29, 59, tzinfo=dt.UTC)) is busy
    assert (
        effective_status(busy, set_at, dt.datetime(2026, 11, 25, 18, 30, tzinfo=dt.UTC)) is QueueStatus.NORMAL
    )
    assert effective_status(QueueStatus.NORMAL, set_at, set_at) is QueueStatus.NORMAL


def test_expired_busy_reads_as_normal_through_the_api(client: TestClient) -> None:
    book: QueueBook = client.app.state.queue_book  # type: ignore[attr-defined]
    clock = {"now": dt.datetime(2026, 11, 25, 9, 0, tzinfo=dt.UTC)}  # 14:30 Colombo
    book.clock = lambda: clock["now"]
    r = client.put("/v1/officer/offices/ds-kuruwita/queue", json={"status": "busy"}, headers=OFFICER)
    assert r.json()["queueStatus"] == "busy"
    assert r.json()["queueUpdatedAt"].startswith("2026-11-25T09:00:00")

    clock["now"] = dt.datetime(2026, 11, 25, 18, 0, tzinfo=dt.UTC)  # 23:30 Colombo, same day
    assert client.get("/v1/offices/ds-kuruwita").json()["queueStatus"] == "busy"
    clock["now"] = dt.datetime(2026, 11, 25, 19, 0, tzinfo=dt.UTC)  # 00:30 next day in Colombo
    detail = client.get("/v1/offices/ds-kuruwita").json()
    assert detail["queueStatus"] == "normal"
    listed = {o["id"]: o for o in client.get("/v1/offices").json()["items"]}
    assert listed["ds-kuruwita"]["queueStatus"] == "normal"


def test_every_kb_reader_sees_expired_busy_as_normal(office_data: Path, tmp_path: Path) -> None:
    """Agents read offices straight from the kb; they must not see yesterday's "busy"."""
    kb = LocalKnowledgeBase(office_data)
    clock = {"now": dt.datetime(2026, 11, 25, 9, 0, tzinfo=dt.UTC)}  # 14:30 Colombo
    book = QueueBook(kb, JsonDocStore(tmp_path / "queue"), clock=lambda: clock["now"])
    book.set("ds-kuruwita", QueueStatus.BUSY, "Officer")

    def statuses() -> set[QueueStatus]:
        office = kb.get_office("ds-kuruwita")
        assert office is not None
        return {
            office.queue_status,
            next(o for o in kb.offices() if o.id == "ds-kuruwita").queue_status,
            next(o for o, _ in kb.offices_for() if o.id == "ds-kuruwita").queue_status,
        }

    assert statuses() == {QueueStatus.BUSY}
    clock["now"] = dt.datetime(2026, 11, 25, 19, 0, tzinfo=dt.UTC)  # 00:30 next day in Colombo
    assert statuses() == {QueueStatus.NORMAL}


# -- Google Places enrichment ------------------------------------------------------

RAW_PLACE = {
    "googleMapsUri": "https://maps.google.com/?cid=123",
    "rating": 4.1,
    "userRatingCount": 37,
    "currentOpeningHours": {"openNow": True},
    "regularOpeningHours": {"weekdayDescriptions": ["Monday: 8:30 AM – 4:15 PM", "Sunday: Closed"]},
}


class FakePlaces:
    def __init__(self, fail: bool = False) -> None:
        self.calls: list[tuple[str, str, str]] = []
        self.fail = fail

    async def __call__(self, place_id: str, language: str, api_key: str) -> dict[str, Any]:
        self.calls.append((place_id, language, api_key))
        if self.fail:
            raise TimeoutError("simulated")
        return RAW_PLACE


def test_detail_adds_places_when_key_and_place_id(client: TestClient) -> None:
    fake = FakePlaces()
    client.app.state.places = PlacesClient("maps-key", fake)  # type: ignore[attr-defined]
    body = client.get("/v1/offices/ds-kuruwita", params={"lang": "si"}).json()
    assert body["places"]["googleMapsUri"] == "https://maps.google.com/?cid=123"
    assert body["places"]["rating"] == 4.1
    assert body["places"]["userRatingCount"] == 37
    assert body["places"]["openNow"] is True
    assert body["places"]["weekdayDescriptions"][0].startswith("Monday")
    assert "fetchedAt" in body["places"]
    # The curated record stays authoritative and unchanged.
    assert body["hours"] == [{"days": [0, 1, 2, 3, 4], "open": "08:30", "close": "16:15"}]
    assert fake.calls == [(PLACE_ID, "si", "maps-key")]
    # No placeId -> no lookup at all.
    assert "places" not in client.get("/v1/offices/rgd-ratnapura").json()
    assert len(fake.calls) == 1
    assert client.get("/v1/offices/ds-kuruwita", params={"lang": "xx"}).status_code == 422


async def test_places_cache_and_expiry() -> None:
    fake = FakePlaces()
    clock = {"t": 1000.0}
    places = PlacesClient("k", fake, monotonic=lambda: clock["t"])
    first = await places.get(PLACE_ID, "en")
    assert first is not None
    assert await places.get(PLACE_ID, "en") == first
    assert len(fake.calls) == 1
    await places.get(PLACE_ID, "ta")  # a different language is its own entry
    assert len(fake.calls) == 2
    clock["t"] += 6 * 3600 + 1
    await places.get(PLACE_ID, "en")
    assert len(fake.calls) == 3


async def test_places_failure_is_silent_and_briefly_cached(client: TestClient) -> None:
    fake = FakePlaces(fail=True)
    clock = {"t": 0.0}
    places = PlacesClient("k", fake, monotonic=lambda: clock["t"])
    assert await places.get(PLACE_ID) is None
    assert await places.get(PLACE_ID) is None
    assert len(fake.calls) == 1
    clock["t"] += 301
    fake.fail = False
    assert await places.get(PLACE_ID) is not None

    client.app.state.places = PlacesClient("k", FakePlaces(fail=True))  # type: ignore[attr-defined]
    r = client.get("/v1/offices/ds-kuruwita")
    assert r.status_code == 200
    assert "places" not in r.json()


async def test_places_disabled_without_key_or_bad_id() -> None:
    fake = FakePlaces()
    assert await PlacesClient(None, fake).get(PLACE_ID) is None
    assert await PlacesClient("k", fake).get("../../etc") is None
    assert await PlacesClient("k", fake).get(None) is None
    assert fake.calls == []


def test_parse_place_is_defensive() -> None:
    now = dt.datetime(2026, 11, 25, tzinfo=dt.UTC)
    info = parse_place(
        {"googleMapsUri": "javascript:alert(1)", "regularOpeningHours": {"weekdayDescriptions": [1, "Mon"]}},
        now,
    )
    assert info.google_maps_uri is None
    assert info.weekday_descriptions == ["Mon"]
    assert info.open_now is None
    assert "regularOpeningHours.weekdayDescriptions" in FIELD_MASK
