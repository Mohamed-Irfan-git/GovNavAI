"""Integration tests: the real knowledge base, every official form and every procedure,
through the HTTP API, with the agent service in offline mode (no network, no keys).

Unit tests check each part on its own; these check that the parts fit together: the
seed data, the form maps and their PDFs, retrieval and the agents, letters, offices and
the officer-only routes.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

import pymupdf
import pytest
from fastapi.testclient import TestClient

from govnav_agents.agents.deps import build_deps
from govnav_agents.api.main import create_app
from govnav_agents.api.security import RateLimiter
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.paths import REPO_ROOT
from govnav_agents.settings import Settings

DATA = REPO_ROOT / "data"
FORM_IDS = sorted(p.parent.name for p in (DATA / "forms").glob("*/form_map.json"))
PROCEDURES = {
    p["id"]: p
    for p in (json.loads(f.read_text(encoding="utf-8")) for f in sorted((DATA / "procedures").glob("*.json")))
}
VARIETIES = ("en", "si", "ta", "singlish", "tanglish")

# A synthetic citizen (never real data): every profile key the forms use.
PROFILE: dict[str, Any] = {
    "fullNameEn": "KUMARI PERERA",
    "fullNameSi": "කුමාරි පෙරේරා",
    "fullNameTa": "குமாரி பெரேரா",
    "nameWithInitials": "K. Perera",
    "nic": "198567812345",
    "dateOfBirth": "1985-06-27",
    "gender": "female",
    "address": {
        "en": "12, Temple Road, Kuruwita",
        "si": "12, පන්සල පාර, කුරුවිට",
        "ta": "12, கோவில் வீதி, குருவிட்ட",
    },
    "gnDivisionCode": "88C",
    "gnDivisionName": "Ekneligoda",
    "dsDivision": "Kuruwita",
    "district": "Ratnapura",
    "phone": "0771234567",
    "occupation": "Seamstress",
    "civilStatus": "married",
    "preferredLanguage": "si",
    "confirmedKeys": [
        "fullNameEn",
        "fullNameSi",
        "fullNameTa",
        "nameWithInitials",
        "nic",
        "dateOfBirth",
        "gender",
        "address.en",
        "address.si",
        "address.ta",
        "gnDivisionCode",
        "gnDivisionName",
        "dsDivision",
        "district",
        "phone",
        "occupation",
        "civilStatus",
    ],
    "consentAt": "2026-12-01T09:00:00+05:30",
}


@pytest.fixture(scope="module")
def api() -> Iterator[TestClient]:
    deps = build_deps(Settings(GOVNAV_LLM_MODE="offline", GEMINI_API_KEY=None), LocalKnowledgeBase())
    with TestClient(create_app(deps)) as client:
        # These tests send many requests from one client; the per-client limits are tested elsewhere.
        loose = RateLimiter(rate_per_min=100_000, burst=100_000)
        for name in ("ask_limiter", "letter_limiter", "upload_limiter"):
            setattr(client.app.state, name, loose)  # type: ignore[attr-defined]
        yield client


def typed_value(field: dict[str, Any]) -> str | None:
    """What a citizen would type into a field the profile could not fill."""
    kind = field["type"]
    if kind in ("signature", "checkbox") or field.get("copyOf") or field.get("sumOf"):
        return None
    if kind == "choice":
        return str(field["options"][0]["value"])
    sample = {"date": "2010.03.14", "money": "25000", "nic": "198567812345", "phone": "0771234567"}.get(kind)
    if sample:
        return sample
    text = "Kuruwita"
    return text[: field["maxChars"]] if field.get("maxChars") else text


def pdf_text_chars(pdf: bytes) -> int:
    doc = pymupdf.open(stream=pdf, filetype="pdf")
    try:
        return sum(len(page.get_text()) for page in doc)
    finally:
        doc.close()


# ---------------------------------------------------------------------------
# Every official form: map → plan → fill → PDF
# ---------------------------------------------------------------------------


def test_every_form_belongs_to_a_procedure() -> None:
    linked = {fid for p in PROCEDURES.values() for fid in p.get("formIds") or []}
    assert len(FORM_IDS) == 10
    assert set(FORM_IDS) <= linked, set(FORM_IDS) - linked


@pytest.mark.parametrize("form_id", FORM_IDS)
def test_form_plans_and_fills_through_the_api(api: TestClient, form_id: str) -> None:
    form = api.get(f"/v1/forms/{form_id}").json()
    blank = api.get(f"/v1/forms/{form_id}/blank.pdf")
    assert blank.status_code == 200 and blank.content.startswith(b"%PDF-")

    plan = api.post(f"/v1/forms/{form_id}/plan", json={"profile": PROFILE, "language": "si"})
    assert plan.status_code == 200, plan.text
    fields = plan.json()["fields"]
    assert len(fields) == len(form["fields"])
    # Profile fields arrive filled; nothing an officer writes is ever filled in.
    assert any(f["status"] == "auto" and f["value"] for f in fields)
    assert all(f["value"] is None for f in fields if f["status"] == "officer")

    values: dict[str, str] = {}
    for f in fields:
        if f["status"] in ("officer", "manual"):
            continue
        value = f["value"] or typed_value(f)
        if value:
            values[f["id"]] = value
    filled = api.post(f"/v1/forms/{form_id}/fill", json={"values": values, "language": "si"})
    assert filled.status_code == 200, filled.text
    assert filled.headers["content-type"] == "application/pdf"
    assert filled.headers["cache-control"] == "no-store"
    doc = pymupdf.open(stream=filled.content, filetype="pdf")
    assert doc.page_count == form["pageCount"]
    doc.close()
    assert pdf_text_chars(filled.content) > pdf_text_chars(blank.content)


@pytest.mark.parametrize("form_id", FORM_IDS)
def test_form_map_boxes_stay_on_the_page_and_apart(form_id: str) -> None:
    form = json.loads((DATA / "forms" / form_id / "form_map.json").read_text(encoding="utf-8"))
    boxes: list[tuple[str, int, dict[str, float]]] = []
    for f in form["fields"]:
        for b in [f["bbox"], *(o["bbox"] for o in f.get("options") or [] if o.get("bbox"))]:
            assert b["x"] >= 0 and b["y"] >= 0 and b["x"] + b["w"] <= 1.0001 and b["y"] + b["h"] <= 1.0001, f[
                "id"
            ]
        if f["fillMode"] in ("officer", "manual") or any(o.get("bbox") for o in f.get("options") or []):
            continue  # officer areas and tick-box groups span regions on purpose
        boxes.append((f["id"], f["page"], f["bbox"]))
    for i, (a_id, a_page, a) in enumerate(boxes):
        for b_id, b_page, b in boxes[i + 1 :]:
            if a_page != b_page:
                continue
            w = min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"])
            h = min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"])
            assert w <= 0.002 or h <= 0.002, f"{form_id}: {a_id} overlaps {b_id}"


def test_a_value_too_long_for_its_letter_boxes_is_refused(api: TestClient) -> None:
    r = api.post("/v1/forms/drp-178-nic-application/fill", json={"values": {"name-si-surname": "x" * 40}})
    assert r.status_code == 422


def test_officer_and_signature_fields_cannot_be_printed(api: TestClient) -> None:
    r = api.post("/v1/forms/drp-178-nic-application/fill", json={"values": {"office-use": "approved"}})
    assert r.status_code == 422


# ---------------------------------------------------------------------------
# Every procedure: asked in five varieties, then its pages, offices and letter
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("procedure_id", sorted(PROCEDURES))
def test_procedure_is_found_in_every_language_variety(api: TestClient, procedure_id: str) -> None:
    questions = PROCEDURES[procedure_id]["exampleQuestions"]
    for variety in VARIETIES:
        ask = api.post("/v1/ask", json={"message": questions[variety][0], "uiLanguage": "si"})
        assert ask.status_code == 200, ask.text
        card = ask.json()["card"]
        assert card["kind"] == "answer", (variety, card)
        assert card["procedureId"] == procedure_id, (variety, questions[variety][0])
        assert card["grounded"] is True


@pytest.mark.parametrize("procedure_id", sorted(PROCEDURES))
def test_procedure_pages_offices_and_letter(api: TestClient, procedure_id: str) -> None:
    detail = api.get(f"/v1/procedures/{procedure_id}")
    assert detail.status_code == 200
    procedure = detail.json()["procedure"]
    assert procedure["sources"], "every procedure cites its sources"
    for doc in procedure["requiredDocuments"]:
        if doc.get("formId"):
            assert doc["formId"] in procedure["formIds"], doc["id"]

    offices = api.get("/v1/offices", params={"procedureId": procedure_id}).json()["items"]
    assert offices, "every procedure has at least one office"
    office = api.get(f"/v1/offices/{offices[0]['id']}")
    assert office.status_code == 200

    letter = api.post(
        "/v1/letters/draft",
        json={
            "procedureId": procedure_id,
            "language": "si",
            "profile": PROFILE,
            "purpose": "රැකියාවකට අයදුම් කිරීමට",
        },
    )
    assert letter.status_code == 200, letter.text
    body = letter.json()
    assert body["source"] == "template"  # offline: the standard wording, never a model
    assert body["recipient"] and body["body"]
    pdf = api.post("/v1/letters/pdf", json=body)
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")


def test_follow_up_question_stays_on_the_same_procedure(api: TestClient) -> None:
    first = api.post(
        "/v1/ask", json={"message": "How do I get an income certificate?", "uiLanguage": "en"}
    ).json()
    assert first["card"]["procedureId"] == "income-certificate"
    follow = api.post(
        "/v1/ask",
        json={"message": "How much does it cost?", "uiLanguage": "en", "sessionId": first["sessionId"]},
    ).json()
    assert follow["sessionId"] == first["sessionId"]
    assert follow["card"].get("procedureId") == "income-certificate"


def test_out_of_scope_question_is_declined_with_the_hotline(api: TestClient) -> None:
    card = api.post("/v1/ask", json={"message": "How do I renew my passport?", "uiLanguage": "en"}).json()[
        "card"
    ]
    assert card["kind"] == "decline"
    assert card["hotline"] == "1919"


def test_every_office_handles_known_procedures(api: TestClient) -> None:
    offices = api.get("/v1/offices").json()["items"]
    assert len(offices) == 12
    for office in offices:
        assert set(office.get("handles") or []) <= set(PROCEDURES), office["id"]
        assert office["location"]["lat"] and office["location"]["lng"]


# ---------------------------------------------------------------------------
# The officer console is closed to citizens
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/v1/officer/me"),
        ("GET", "/v1/officer/insights"),
        ("GET", "/v1/officer/procedures"),
        ("POST", "/v1/officer/forms/validate"),
        ("POST", "/v1/officer/feedback/visit"),
    ],
)
def test_officer_routes_need_sign_in(api: TestClient, method: str, path: str) -> None:
    r = api.request(method, path, json={})
    assert r.status_code in (401, 403), (path, r.status_code)
