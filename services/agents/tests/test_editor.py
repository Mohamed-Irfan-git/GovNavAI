"""Procedure editor: offline drafter, citation guard, revise overlay, approval and the HTTP routes.

Every test runs against a throw-away copy of the synthetic knowledge base and a temporary
runtime folder, so the real ``data/`` folder is never touched.
"""

from __future__ import annotations

import dataclasses
import json
import shutil
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pymupdf
import pytest
from fastapi.testclient import TestClient

from govnav_agents import paths
from govnav_agents.agents.deps import Deps, build_deps
from govnav_agents.api.main import create_app
from govnav_agents.api.officer import ACCESS_CODE_NAME
from govnav_agents.editor.citations import CitationCheck, SourceText, covers, normalise, verify
from govnav_agents.editor.drafting import build_record
from govnav_agents.editor.extraction import ExtractedCitation, ExtractedText, ProcedureExtraction
from govnav_agents.editor.gemini import DraftRequest
from govnav_agents.editor.heuristic import MODEL_ID, draft_offline
from govnav_agents.editor.service import EditorService
from govnav_agents.editor.source import UnsupportedSourceError, load_source
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.schemas import OfficerAuthMethod, OfficerProfile
from govnav_agents.settings import Settings

OFFICER = {"authorization": "Bearer good"}
CODE = {"x-officer-token": "code-123"}
GOOGLE_OFFICER = OfficerProfile(
    name="W. A. Perera", email="officer@kuruwita.gov.lk", method=OfficerAuthMethod.GOOGLE
)

PAGE_1 = [
    "Divisional Secretariat, Kuruwita",
    "Circular No. 07/2026: Income certificates",
    "",
    "Any permanent resident of the division who is over 18 years may apply for this certificate.",
    "",
    "A fee of Rs. 250 is payable at the counter for each certificate.",
]
PAGE_2 = [
    "The certificate will be issued within 7 working days of the application.",
    "",
    "Required documents:",
    "- National Identity Card copy",
    "- Grama Niladhari recommendation letter",
    "- Proof of residence such as an electricity bill",
]


def _pdf(*pages: list[str]) -> bytes:
    doc = pymupdf.open()
    for lines in pages:
        page = doc.new_page()
        y = 72.0
        for line in lines:
            if line:
                page.insert_text((72, y), line, fontsize=11)
            y += 18
    data: bytes = doc.tobytes()
    doc.close()
    return data


CIRCULAR = _pdf(PAGE_1, PAGE_2)


def _fake_verifier(token: str) -> dict[str, Any]:
    if token != "good":
        raise ValueError("invalid token")
    return {
        "iss": "https://securetoken.google.com/govnav-test",
        "email": "officer@kuruwita.gov.lk",
        "email_verified": True,
        "name": "W. A. Perera",
        "firebase": {"sign_in_provider": "google.com"},
    }


@pytest.fixture
def tmp_data(data_dir: Path, tmp_path: Path) -> Path:
    root = tmp_path / "data"
    shutil.copytree(data_dir, root)
    return root


@pytest.fixture
def runtime(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    folder = tmp_path / "runtime"
    monkeypatch.setattr(paths, "RUNTIME_DIR", folder)
    return folder


def _deps(data: Path, **env: Any) -> Deps:
    settings = Settings(
        GOVNAV_LLM_MODE="offline",
        GEMINI_API_KEY=None,
        FIREBASE_PROJECT_ID="govnav-test",
        GOVNAV_OFFICER_EMAILS="officer@kuruwita.gov.lk",
        GOVNAV_OFFICER_TOKEN="code-123",
        **env,
    )
    return build_deps(settings, LocalKnowledgeBase(data))


def _client_for(deps: Deps) -> Iterator[TestClient]:
    app = create_app(deps)
    with TestClient(app) as client:
        app.state.officer_verifier = _fake_verifier
        yield client


@pytest.fixture
def client(tmp_data: Path, runtime: Path) -> Iterator[TestClient]:
    yield from _client_for(_deps(tmp_data))


def _upload(
    client: TestClient,
    procedure_id: str = "income-certificate",
    data: bytes = CIRCULAR,
    filename: str = "circular.pdf",
    headers: dict[str, str] | None = None,
) -> Any:
    return client.post(
        "/v1/officer/procedures/drafts",
        headers=OFFICER if headers is None else headers,
        data={
            "procedureId": procedure_id,
            "sourceTitle": "Kuruwita DS circular 07/2026",
            "sourceUrl": "https://kuruwita.ds.gov.lk/circular-07-2026.pdf",
            "publisher": "Divisional Secretariat, Kuruwita",
        },
        files={"file": (filename, data, "application/pdf")},
    )


def _complete(record: dict[str, Any]) -> dict[str, Any]:
    """Fill every empty translation with a marked copy, the way an officer would before approving."""

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if set(node) == {"en", "si", "ta"}:
                en = node["en"] or node["si"] or node["ta"]
                return {
                    "en": en,
                    "si": node["si"] or f"{en} (සිං)",
                    "ta": node["ta"] or f"{en} (த)",
                }
            return {k: walk(v) for k, v in node.items()}
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    out: dict[str, Any] = walk(record)
    return out


def _cites(draft: dict[str, Any], field: str) -> list[dict[str, Any]]:
    return [c for c in draft["citations"] if c["field"] == field]


# ---------------------------------------------------------------------------
# Pure pieces
# ---------------------------------------------------------------------------


def test_offline_drafter_reads_fee_time_documents_and_eligibility() -> None:
    source = load_source(CIRCULAR, "circular.pdf", "application/pdf")
    assert source.type == "pdf" and len(source.pages) == 2
    ext, warnings = draft_offline(source.pages)
    assert ext.fee_amount_lkr == 250 and ext.fee_is_free is False
    assert ext.max_days == 7 and ext.min_days is None
    assert [d.name.en for d in ext.required_documents] == [
        "National Identity Card copy",
        "Grama Niladhari recommendation letter",
        "Proof of residence such as an electricity bill",
    ]
    assert ext.eligibility is not None and "permanent resident" in (ext.eligibility.en or "")
    by_field = {c.field: c for c in ext.citations}
    assert by_field["fee.amountLkr"].page == 1 and "Rs. 250" in by_field["fee.amountLkr"].quote
    assert by_field["processingTime.maxDays"].page == 2
    assert "within 7 working days" in by_field["processingTime.maxDays"].quote
    assert by_field["requiredDocuments[1]"].page == 2
    assert by_field["requiredDocuments[1]"].quote == "Grama Niladhari recommendation letter"
    assert by_field["eligibility"].page == 1
    assert any("not by AI" in w for w in warnings)


def test_offline_drafter_reads_free_and_ranges_in_text() -> None:
    pages = [
        "This service is provided free of charge.\n"
        "Certificates are issued in 3 to 5 working days.\n"
        "Documents to bring\n"
        "1. Copy of the deed\n"
        "2. Survey plan"
    ]
    ext, _ = draft_offline(pages)
    assert ext.fee_is_free is True and ext.fee_amount_lkr is None
    assert (ext.min_days, ext.max_days) == (3, 5)
    assert [d.name.en for d in ext.required_documents] == ["Copy of the deed", "Survey plan"]


def test_offline_drafter_prefers_issue_time_over_applicant_deadline() -> None:
    ext, _ = draft_offline(
        [
            "Applications must be submitted within 14 days of the event.\n"
            "The fee is Rs. 100.\n"
            "The certificate is issued in 5 working days."
        ]
    )
    assert ext.max_days == 5
    assert ext.processing_text is not None and "issued in 5" in (ext.processing_text.en or "")
    reversed_range, _ = draft_offline(["Certificates are issued in 14 to 7 working days."])
    assert (reversed_range.min_days, reversed_range.max_days) == (7, 14)


def test_dropped_empty_step_renumbers_step_citations() -> None:
    ext = ProcedureExtraction(
        source_language="en",
        steps=[
            ExtractedText(en=""),
            ExtractedText(en="Pay the fee at the counter"),
            ExtractedText(en="Collect it"),
        ],
    )
    cites = [
        CitationCheck("steps[0]", 1, "nothing"),
        CitationCheck("steps[1]", 1, "Pay the fee"),
        CitationCheck("steps[2]", 1, "Collect it"),
    ]
    built = build_record(None, "new-thing", ext, cites, ai_translated=True)
    assert [s["en"] for s in built.record["steps"]] == ["Pay the fee at the counter", "Collect it"]
    assert [(c.field, c.quote) for c in built.citations] == [
        ("steps[0]", "Pay the fee"),
        ("steps[1]", "Collect it"),
    ]


def test_offline_drafter_reads_sinhala_amount() -> None:
    ext, _ = draft_offline(["මෙම සහතිකය සඳහා ගාස්තුව රු. 100 කි."])
    assert ext.fee_amount_lkr == 100
    assert ext.fee_text is not None and ext.fee_text.si and not ext.fee_text.en


def test_citation_guard_drops_made_up_quotes_and_fixes_pages() -> None:
    source = SourceText(["A fee of Rs. 250 is\npayable at the counter.", "Issued within 7 days."])
    kept, warnings = verify(
        [
            CitationCheck("fee.amountLkr", 1, "a FEE of rs. 250 is payable"),  # case and line wrap
            CitationCheck("processingTime.maxDays", 1, "Issued within 7 days"),  # wrong page
            CitationCheck("eligibility", 1, "Only women over 60 may apply"),  # not in the source
        ],
        source,
    )
    assert [(c.field, c.page) for c in kept] == [("fee.amountLkr", 1), ("processingTime.maxDays", 2)]
    assert len(warnings) == 1 and "eligibility" in warnings[0]
    assert normalise("“Rs. 250”") == '"rs. 250"'
    assert covers("requiredDocuments[1]", "requiredDocuments[1].name")
    assert not covers("requiredDocuments[1]", "requiredDocuments[10]")


def test_upload_type_is_sniffed_from_bytes() -> None:
    with pytest.raises(UnsupportedSourceError):
        load_source(b"MZ\x90\x00 not a circular", "circular.pdf", "application/pdf")
    assert load_source(b"Fee: Rs. 50", "notice.txt", "text/plain").type == "txt"


async def test_gemini_path_drops_fabricated_citation(tmp_data: Path, tmp_path: Path) -> None:
    calls: list[DraftRequest] = []

    async def fake_pro(req: DraftRequest) -> ProcedureExtraction:
        calls.append(req)
        return ProcedureExtraction(
            source_language="en",
            fee_amount_lkr=500,
            fee_text=ExtractedText(en="A fee of Rs. 500 applies.", si="රු. 500 ගාස්තුවක් අය කෙරේ.", ta="ரூ. 500"),
            max_days=7,
            citations=[
                ExtractedCitation(
                    field="fee.amountLkr", page=1, quote="A fee of Rs. 500 applies"
                ),  # invented
                ExtractedCitation(field="processingTime.maxDays", page=2, quote="within 7 working days"),
            ],
        )

    deps = dataclasses.replace(_deps(tmp_data), mode="gemini")
    service = EditorService(deps, tmp_path / "rt", fake_pro)
    source = load_source(CIRCULAR, "c.pdf", None)
    draft = await service.create_draft(
        source=source, procedure_id="income-certificate", source_title="Circular 07", officer=GOOGLE_OFFICER
    )
    assert calls and calls[0].revising and not calls[0].need_transcript
    assert [c.field for c in draft.citations] == ["processingTime.maxDays"]
    assert draft.citations[0].page == 2
    assert any("Removed a citation for fee.amountLkr" in w for w in draft.warnings)
    assert any(w.startswith("No source quote for:") and "fee.amountLkr" in w for w in draft.warnings)
    assert any("drafted by AI" in w for w in draft.warnings)
    assert draft.record["fee"]["amountLkr"] == 500  # the value stays for the officer to check
    assert draft.model != MODEL_ID


# ---------------------------------------------------------------------------
# HTTP routes
# ---------------------------------------------------------------------------


def test_officer_routes_need_sign_in(client: TestClient) -> None:
    assert client.get("/v1/officer/procedures").status_code == 401
    assert client.get("/v1/officer/procedures/income-certificate").status_code == 401
    assert _upload(client, headers={}).status_code == 401
    assert client.get("/v1/officer/procedures/drafts/draft-abc/source").status_code == 401
    r = client.post("/v1/officer/procedures/drafts/draft-abc/approve", json={"record": {}})
    assert r.status_code == 401


def test_list_and_live_record(client: TestClient) -> None:
    r = client.get("/v1/officer/procedures", headers=OFFICER)
    assert r.status_code == 200
    body = r.json()
    ids = {p["id"] for p in body["items"]}
    assert {"income-certificate", "birth-certificate-copy"} <= ids
    assert body["drafts"] == []
    live = client.get("/v1/officer/procedures/income-certificate", headers=OFFICER).json()
    assert live["id"] == "income-certificate" and live["verification"]["verifiedBy"] == "Test Officer"
    assert client.get("/v1/officer/procedures/nope", headers=OFFICER).status_code == 404


def test_revise_overlays_live_record(client: TestClient, runtime: Path) -> None:
    r = _upload(client)
    assert r.status_code == 200, r.text
    draft = r.json()
    assert draft["model"] == MODEL_ID and draft["status"] == "draft"
    assert draft["baseVersion"] == 1 and draft["createdBy"] == "W. A. Perera"
    rec = draft["record"]
    # Live fields the circular does not mention are kept.
    assert rec["name"]["en"] == "Income certificate"
    assert rec["steps"][0]["en"] == "Visit the GN"
    assert rec["officeType"] == "DS"
    # Drafted fields are overlaid.
    assert rec["fee"]["amountLkr"] == 250 and rec["fee"]["isFree"] is False
    assert rec["fee"]["short"]["en"] == "Rs 250"
    assert rec["processingTime"]["maxDays"] == 7 and "minDays" not in rec["processingTime"]
    names = [d["name"]["en"] for d in rec["requiredDocuments"]]
    assert names[:3] == [
        "National Identity Card copy",
        "Grama Niladhari recommendation letter",
        "Proof of residence such as an electricity bill",
    ]
    assert any("requiredDocuments" in w and "not in the circular" in w for w in draft["warnings"])
    fee = _cites(draft, "fee.amountLkr")
    assert fee and fee[0]["page"] == 1 and "Rs. 250" in fee[0]["quote"]
    assert _cites(draft, "requiredDocuments[2]")[0]["page"] == 2
    # Source kept by hash, with its page text, and described as a SourceRef.
    src = draft["source"]
    assert src["kind"] == "circular" and src["url"].startswith("https://kuruwita")
    assert (runtime / "draft-sources" / f"{draft['sourceSha256']}.pdf").read_bytes() == CIRCULAR
    assert (runtime / "drafts" / f"{draft['id']}.json").is_file()

    listing = client.get("/v1/officer/procedures", headers=OFFICER).json()
    assert listing["drafts"][0]["id"] == draft["id"] and listing["drafts"][0]["status"] == "draft"

    s = client.get(f"/v1/officer/procedures/drafts/{draft['id']}/source", headers=OFFICER)
    assert s.status_code == 200 and s.content == CIRCULAR
    assert s.headers["content-type"] == "application/pdf"
    assert s.headers["cache-control"] == "no-store"


def test_new_procedure_is_a_partial_record(client: TestClient) -> None:
    r = _upload(client, procedure_id="land-permit-transfer")
    assert r.status_code == 200
    draft = r.json()
    assert draft["baseVersion"] is None
    assert draft["record"]["id"] == "land-permit-transfer" and draft["record"]["category"] is None
    assert any(w.startswith("New procedure") for w in draft["warnings"])
    assert any("Write the missing translations" in w for w in draft["warnings"])


def test_upload_errors(client: TestClient) -> None:
    r = _upload(client, data=b"GIF89a....", filename="x.gif")
    assert r.status_code == 415
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    assert _upload(client, data=png, filename="notice.png").status_code == 503  # offline cannot read photos
    bad_id = client.post(
        "/v1/officer/procedures/drafts",
        headers=OFFICER,
        data={"procedureId": "../etc", "sourceTitle": "Circular"},
        files={"file": ("c.pdf", CIRCULAR, "application/pdf")},
    )
    assert bad_id.status_code == 422


def test_save_rechecks_citations(client: TestClient) -> None:
    draft = _upload(client).json()
    record = draft["record"]
    record["synonyms"] = [*record["synonyms"], "income letter"]
    citations = [
        *draft["citations"],
        {"field": "eligibility", "sourceId": "anything", "page": 1, "quote": "Only women may apply"},
    ]
    r = client.put(
        f"/v1/officer/procedures/drafts/{draft['id']}",
        headers=OFFICER,
        json={"record": record, "citations": citations},
    )
    assert r.status_code == 200
    saved = r.json()
    assert "income letter" in saved["record"]["synonyms"]
    assert len(saved["citations"]) == len(draft["citations"])
    assert all(c["sourceId"] == draft["source"]["id"] for c in saved["citations"])
    assert any("Removed a citation for eligibility" in w for w in saved["warnings"])


def test_approve_publishes_bumps_version_and_feeds_retrieval(client: TestClient, tmp_data: Path) -> None:
    draft = _upload(client).json()
    url = f"/v1/officer/procedures/drafts/{draft['id']}"

    # As drafted, the new documents have English names only: the record must not go live.
    invalid = client.post(f"{url}/approve", headers=OFFICER, json={"record": draft["record"]})
    assert invalid.status_code == 422
    errors = invalid.json()["detail"]
    assert errors and all(set(e) == {"loc", "msg"} for e in errors)
    assert any(e["loc"][0] == "requiredDocuments" for e in errors)
    assert "National Identity Card" not in invalid.text  # never echo submitted values

    record = _complete(draft["record"])
    record["synonyms"] = [*record["synonyms"], "qorvexa permit"]
    record["verification"] = {"status": "approved", "sourceRef": "test-source", "verifiedBy": "Someone else"}
    r = client.post(
        f"{url}/approve", headers=OFFICER, json={"record": record, "note": "Checked, call 0771234567"}
    )
    assert r.status_code == 200, r.text
    proc = r.json()["procedure"]
    assert proc["version"] == 2
    src_id = draft["source"]["id"]
    assert proc["verification"]["verifiedBy"] == "W. A. Perera"  # from the session, not the body
    assert proc["verification"]["sourceRef"] == src_id
    # The live fixture is sample data and the officer did not clear the flag, so it carries over.
    assert proc["verification"]["demoData"] is True
    assert any(s["id"] == src_id for s in proc["sources"])
    assert proc["fieldSources"]["fee"][0] == src_id
    assert src_id in proc["fieldSources"]["requiredDocuments"]

    path = tmp_data / "procedures" / "income-certificate.json"
    raw = path.read_bytes()
    assert b"\r\n" not in raw and raw.endswith(b"\n")
    on_disk = json.loads(raw)
    assert on_disk["version"] == 2 and on_disk["fee"]["amountLkr"] == 250
    assert "amountLkr" in on_disk["fee"] and "conditional" not in on_disk["requiredDocuments"][0]

    app_deps: Deps = client.app.state.deps  # type: ignore[attr-defined]
    hit = app_deps.retriever.search("qorvexa permit").top
    assert hit is not None and hit.procedure_id == "income-certificate"
    live = client.get("/v1/officer/procedures/income-certificate", headers=OFFICER).json()
    assert live["version"] == 2

    decided = client.get(url, headers=OFFICER).json()
    assert decided["status"] == "approved" and decided["decidedBy"] == "W. A. Perera"
    assert decided["note"] == "Checked, call [PHONE]"
    assert client.post(f"{url}/approve", headers=OFFICER, json={"record": record}).status_code == 409
    assert client.put(url, headers=OFFICER, json={"record": record}).status_code == 409


def test_ask_finds_newly_approved_synonym(client: TestClient) -> None:
    draft = _upload(client, procedure_id="birth-certificate-copy").json()
    record = _complete(draft["record"])
    record["synonyms"] = [*record["synonyms"], "zentharo extract"]
    r = client.post(
        f"/v1/officer/procedures/drafts/{draft['id']}/approve", headers=OFFICER, json={"record": record}
    )
    assert r.status_code == 200, r.text
    ask = client.post("/v1/ask", json={"message": "zentharo extract", "uiLanguage": "en"})
    assert ask.status_code == 200
    card = ask.json()["card"]
    assert card["kind"] == "answer" and card["procedureId"] == "birth-certificate-copy"


def test_named_officer_can_clear_the_sample_data_flag(client: TestClient) -> None:
    draft = _upload(client).json()
    r = client.post(
        f"/v1/officer/procedures/drafts/{draft['id']}/approve",
        headers=OFFICER,
        json={"record": _complete(draft["record"]), "demoData": False},
    )
    assert r.status_code == 200, r.text
    assert r.json()["procedure"]["verification"]["demoData"] is False


def test_retrieval_failure_after_publish_still_closes_the_draft(client: TestClient) -> None:
    draft = _upload(client).json()
    app_deps: Deps = client.app.state.deps  # type: ignore[attr-defined]
    old = app_deps.retriever

    class BrokenEmbedder:
        model_id = "ngram-broken"
        dim = 8

        def embed(self, texts: list[str], task: str) -> object:
            raise RuntimeError("network down")

    old_embedder = old.embedder
    old.embedder = BrokenEmbedder()  # type: ignore[assignment]
    try:
        url = f"/v1/officer/procedures/drafts/{draft['id']}"
        r = client.post(f"{url}/approve", headers=OFFICER, json={"record": _complete(draft["record"])})
        assert r.status_code == 200, r.text
        assert app_deps.retriever is old  # the previous index stays in use
        assert client.get(url, headers=OFFICER).json()["status"] == "approved"
    finally:
        old.embedder = old_embedder


def test_access_code_approval_is_forced_to_sample_data(client: TestClient) -> None:
    draft = _upload(client, headers=CODE).json()
    assert draft["createdBy"] == ACCESS_CODE_NAME
    r = client.post(
        f"/v1/officer/procedures/drafts/{draft['id']}/approve",
        headers=CODE,
        json={"record": _complete(draft["record"]), "demoData": False},
    )
    assert r.status_code == 200, r.text
    verification = r.json()["procedure"]["verification"]
    assert verification["demoData"] is True
    assert verification["verifiedBy"] == ACCESS_CODE_NAME


def test_reject_closes_the_draft(client: TestClient) -> None:
    draft = _upload(client).json()
    url = f"/v1/officer/procedures/drafts/{draft['id']}"
    r = client.post(f"{url}/reject", headers=OFFICER, json={"note": "Wrong circular"})
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert client.post(f"{url}/reject", headers=OFFICER, json={}).status_code == 409
    assert client.get("/v1/officer/procedures/drafts/draft-missing", headers=OFFICER).status_code == 404
    assert client.get("/v1/officer/procedures/drafts/Bad..Id", headers=OFFICER).status_code == 404


def test_stale_draft_is_refused_after_another_approval(client: TestClient) -> None:
    first = _upload(client).json()
    second = _upload(client).json()
    ok = client.post(
        f"/v1/officer/procedures/drafts/{first['id']}/approve",
        headers=OFFICER,
        json={"record": _complete(first["record"])},
    )
    assert ok.status_code == 200
    stale = client.post(
        f"/v1/officer/procedures/drafts/{second['id']}/approve",
        headers=OFFICER,
        json={"record": _complete(second["record"])},
    )
    assert stale.status_code == 409 and stale.json()["detail"] == "live_record_changed"


def test_non_local_backend_refuses_publishing(tmp_data: Path, runtime: Path) -> None:
    for c in _client_for(_deps(tmp_data, GOVNAV_KB_BACKEND="firestore")):
        draft = _upload(c).json()
        r = c.post(
            f"/v1/officer/procedures/drafts/{draft['id']}/approve",
            headers=OFFICER,
            json={"record": _complete(draft["record"])},
        )
        assert r.status_code == 501
