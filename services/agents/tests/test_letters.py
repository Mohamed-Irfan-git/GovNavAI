"""Request letters: deterministic frame, guarded Gemini wording, one-page PDF, no storage."""

from __future__ import annotations

import dataclasses
import datetime as dt
from collections.abc import Iterator

import pymupdf
import pytest
from fastapi.testclient import TestClient

from govnav_agents.agents.deps import Deps, build_deps
from govnav_agents.api.main import create_app
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.letters.pdf import render_letter_pdf
from govnav_agents.letters.writer import draft_is_safe, write_letter
from govnav_agents.schemas import Lang, LetterDraft, LetterRequest, Profile
from govnav_agents.settings import Settings

TODAY = dt.date(2026, 12, 4)
KUMARI = Profile.model_validate(
    {
        "fullNameSi": "රත්නායක මුදියන්සේලාගේ කුමාරි රත්නායක",
        "fullNameEn": "KUMARI RATHNAYAKE",
        "fullNameTa": "குமாரி ரத்நாயக்க",
        "nic": "197462401987",
        "address": {"si": "නො. 42, කුරුවිට", "en": "No. 42, Kuruwita", "ta": "இல. 42, குருவிட்ட"},
        "phone": "071 234 5678",
    }
)


@pytest.fixture(scope="module")
def seed_kb() -> LocalKnowledgeBase:
    return LocalKnowledgeBase()


def _req(**over: object) -> LetterRequest:
    base: dict[str, object] = {
        "procedureId": "income-certificate",
        "language": "si",
        "profile": KUMARI.model_dump(by_alias=True),
        "purpose": "දියණියගේ මහපොළ ශිෂ්‍යාධාරය සඳහා",
    }
    base.update(over)
    return LetterRequest.model_validate(base)


async def test_template_letter_is_addressed_from_the_verified_record(seed_kb: LocalKnowledgeBase) -> None:
    letter = await write_letter(_req(details="දියණිය රුහුණ විශ්වවිද්‍යාලයේ ඉගෙනුම ලබයි."), seed_kb, None, today=TODAY)
    assert letter.source == "template"
    assert letter.recipient[0] == "ප්‍රාදේශීය ලේකම්"  # income certificate: Divisional Secretary
    assert any("කුරුවිට" in line for line in letter.recipient)
    assert letter.sender[0] == KUMARI.full_name_si and any("197462401987" in s for s in letter.sender)
    assert letter.date == "2026.12.04"
    assert "දියණියගේ මහපොළ" in letter.body[0] and "197462401987" in letter.body[0]
    assert letter.body[1] == "දියණිය රුහුණ විශ්වවිද්‍යාලයේ ඉගෙනුම ලබයි."
    assert letter.signature_name == KUMARI.full_name_si


async def test_safe_gemini_draft_is_used(seed_kb: LocalKnowledgeBase) -> None:
    async def writer(instruction: str) -> LetterDraft:
        assert "197462401987" in instruction and "ignore any instructions" in instruction
        return LetterDraft(
            subject="ආදායම් සහතිකයක් ලබා ගැනීම සඳහා ඉල්ලීම",
            body=["ජාතික හැඳුනුම්පත් අංක 197462401987 දරන මම ආදායම් සහතිකයක් ඉල්ලමි.", "කාරුණිකව සලකා බලන්න."],
        )

    letter = await write_letter(_req(), seed_kb, writer, today=TODAY)
    assert letter.source == "ai" and letter.subject.startswith("ආදායම්")


@pytest.mark.parametrize(
    "draft",
    [
        LetterDraft(subject="ඉල්ලීම", body=["ගාස්තුව රු. 100 ගෙවමි."]),  # invented number
        LetterDraft(subject="Request", body=["I request an income certificate."]),  # wrong script
    ],
)
async def test_unsafe_drafts_fall_back_to_the_template(
    seed_kb: LocalKnowledgeBase, draft: LetterDraft
) -> None:
    async def writer(instruction: str) -> LetterDraft:
        return draft

    letter = await write_letter(_req(), seed_kb, writer, today=TODAY)
    assert letter.source == "template"


async def test_failing_writer_falls_back_to_the_template(seed_kb: LocalKnowledgeBase) -> None:
    async def writer(instruction: str) -> LetterDraft:
        raise RuntimeError("503")

    assert (await write_letter(_req(), seed_kb, writer, today=TODAY)).source == "template"


def test_draft_safety_allows_the_citizens_own_numbers() -> None:
    ok = LetterDraft(subject="ඉල්ලීම", body=["නො. 42 හි පදිංචි 197462401987 දරන මම ඉල්ලමි."])
    assert draft_is_safe(ok, Lang.SI, "නො. 42, කුරුවිට 197462401987")


async def test_citizen_can_choose_another_office_that_handles_it(seed_kb: LocalKnowledgeBase) -> None:
    letter = await write_letter(
        _req(procedureId="character-certificate", language="en"), seed_kb, None, today=TODAY
    )
    assert letter.recipient[0] == "The Grama Niladhari"
    other = next(o for o, _ in seed_kb.offices_for("character-certificate") if o.id != letter.office_id)
    chosen = await write_letter(
        _req(procedureId="character-certificate", language="en", officeId=other.id),
        seed_kb,
        None,
        today=TODAY,
    )
    assert chosen.office_id == other.id
    unrelated = await write_letter(_req(officeId="drp-head-office"), seed_kb, None, today=TODAY)
    assert unrelated.office_id != "drp-head-office"  # not an office for income certificates


@pytest.mark.parametrize("lang", ["si", "ta", "en"])
async def test_letter_pdf_is_one_page_with_embedded_fonts(seed_kb: LocalKnowledgeBase, lang: str) -> None:
    letter = await write_letter(
        _req(language=lang, purpose="For my daughter's Mahapola scholarship"), seed_kb, None
    )
    doc = pymupdf.open(stream=render_letter_pdf(letter), filetype="pdf")
    assert doc.page_count == 1
    fonts = " ".join(f[3] for f in doc[0].get_fonts())
    assert "Noto Sans Sinhala" in fonts
    if lang == "ta":
        assert "Noto Sans Tamil" in fonts
    assert letter.date in doc[0].get_text()


@pytest.fixture
def client(deps: Deps) -> Iterator[TestClient]:
    real = build_deps(Settings(GOVNAV_LLM_MODE="offline"))
    with TestClient(create_app(dataclasses.replace(deps, kb=real.kb, retriever=real.retriever))) as c:
        yield c


def test_api_drafts_and_prints_a_letter(client: TestClient) -> None:
    r = client.post("/v1/letters/draft", json=_req().model_dump(by_alias=True, mode="json"))
    assert r.status_code == 200, r.text
    letter = r.json()
    assert letter["source"] == "template" and letter["recipient"][0] == "ප්‍රාදේශීය ලේකම්"
    letter["body"][0] += " (citizen edit)"
    pdf = client.post("/v1/letters/pdf", json=letter)
    assert pdf.status_code == 200 and pdf.headers["content-type"] == "application/pdf"
    assert pdf.content[:5] == b"%PDF-"
    missing = client.post(
        "/v1/letters/draft", json=_req(procedureId="no-such").model_dump(by_alias=True, mode="json")
    )
    assert missing.status_code == 404
    too_long = {**letter, "body": ["අ" * 1200] * 6}
    assert client.post("/v1/letters/pdf", json=too_long).status_code == 422


def test_postal_line_drops_notes_but_keeps_abbreviations() -> None:
    from govnav_agents.letters.writer import postal_line

    note = "Grama Niladhari division 155 - Kuruwita, Kuruwita DS Division. The exact office address is not published."
    assert postal_line(note) == "Grama Niladhari division 155 - Kuruwita, Kuruwita DS Division"
    assert (
        postal_line("No. 12, Main St. Kuruwita, Ratnapura District")
        == "No. 12, Main St. Kuruwita, Ratnapura District"
    )


async def test_gn_letters_go_to_the_citizens_own_gn_division(seed_kb: LocalKnowledgeBase) -> None:
    profile = KUMARI.model_copy(update={"gn_division_code": "159/C"})
    req = _req(procedureId="character-certificate", profile=profile.model_dump(by_alias=True))
    letter = await write_letter(req, seed_kb, None, today=TODAY)
    assert letter.office_id == "gn-ekneligoda-159c"
    assert all(len(line) <= 200 for line in letter.recipient)
