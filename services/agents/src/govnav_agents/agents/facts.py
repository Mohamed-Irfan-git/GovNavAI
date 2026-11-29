"""Record → facts the model may use, and the grounding guard that checks its answer.

The info agent receives ONLY the output of :func:`record_facts`. After it answers,
:func:`check_grounding` rejects any reply that contains a number not present in
those facts (fees, days, form codes, hotline), or that names a different
procedure. A rejected reply is replaced by :func:`template_answer`, which is
written purely from the record.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from govnav_agents.agents.labels import office_label
from govnav_agents.kb.repository import KnowledgeBase
from govnav_agents.schemas import Lang, OfficeType, Procedure

_NUM = re.compile(r"\d+(?:[.,]\d+)*")
# The GIC hotline may always be mentioned.
_ALWAYS_OK = {"1919"}


def record_facts(p: Procedure, lang: Lang) -> dict[str, Any]:
    """The complete set of facts the model is allowed to talk about."""
    return {
        "procedure": p.name.get(lang),
        "summary": p.summary.get(lang),
        "office": office_label(p.office_type, lang),
        "office_flow": p.office_flow.get(lang),
        "fee": p.fee.label(lang),
        "fee_details": p.fee.text.get(lang),
        "is_free": p.fee.is_free,
        "processing_time": p.processing_time.label(lang),
        "processing_time_details": p.processing_time.text.get(lang),
        "documents": [
            d.name.get(lang) + (f" ({d.conditional.get(lang)})" if d.conditional else "")
            for d in p.required_documents
        ],
        "eligibility": p.eligibility.get(lang) if p.eligibility else None,
        "steps": [s.get(lang) for s in p.steps],
        "form_codes": list(p.form_ids),
        "sample_data": p.verification.demo_data,
        "hotline": "1919",
    }


def _numbers(text: str) -> set[str]:
    return {n.replace(",", "") for n in _NUM.findall(text)}


def _facts_text(facts: dict[str, Any]) -> str:
    parts: list[str] = []
    for v in facts.values():
        if isinstance(v, list):
            parts.extend(str(x) for x in v)
        elif v is not None:
            parts.append(str(v))
    return " ".join(parts)


@dataclass(frozen=True, slots=True)
class GroundingResult:
    ok: bool
    unsupported: tuple[str, ...]


def check_grounding(
    answer: str, facts: dict[str, Any], *, other_procedure_names: list[str]
) -> GroundingResult:
    facts_text = _facts_text(facts)
    counts = {str(len(facts.get("documents") or [])), str(len(facts.get("steps") or []))}
    allowed = _numbers(facts_text) | _ALWAYS_OK | counts
    unsupported = sorted(_numbers(answer) - allowed)
    lowered, facts_lower = answer.lower(), facts_text.lower()
    # Another procedure's name is a leak unless this record itself mentions it
    # (e.g. an NIC application legitimately lists a birth certificate).
    leaked = [n for n in other_procedure_names if n and n.lower() in lowered and n.lower() not in facts_lower]
    return GroundingResult(ok=not unsupported and not leaked, unsupported=tuple(unsupported + leaked))


# ---------------------------------------------------------------------------
# checklist_agent tips
# ---------------------------------------------------------------------------

_CURRENCY = re.compile(r"(?:\brs\b\.?|\blkr\b|රු\.?|ரூ\.?|rupee|රුපියල්|ரூபா)", re.I)
_SINHALA = re.compile(r"[඀-෿]")
_TAMIL = re.compile(r"[஀-௿]")

# Everyday words for documents people are often (wrongly) told to bring. A tip that
# uses one of these must find it in the record itself; this catches invented
# documents that are not the name of any KB record.
DOCUMENT_WORDS: dict[Lang, tuple[str, ...]] = {
    Lang.EN: (
        "passport",
        "birth certificate",
        "marriage certificate",
        "death certificate",
        "deed",
        "bank",
        "photo",
        "police",
        "affidavit",
        "receipt",
        "bill",
        "licence",
        "license",
        "payslip",
        "salary slip",
        "letter",
        "envelope",
        "stamp",
        "copy",
        "copies",
    ),
    Lang.SI: (
        "ගමන් බලපත්",
        "උප්පැන්න",
        "විවාහ",
        "මරණ",
        "ඔප්පු",
        "බැංකු",
        "ඡායාරූප",
        "පොලිස්",
        "දිවුරුම්",
        "කුවිතාන්සි",
        "රිසිට්",
        "බිල්පත",
        "බලපත්‍ර",
        "ලිපිය",
        "කවරය",
        "මුද්දර",
        "පිටපත",
    ),
    Lang.TA: (
        "கடவுச்சீட்டு",
        "பிறப்பு",
        "திருமண",
        "இறப்பு",
        "வங்கி",
        "புகைப்பட",
        "பொலிஸ்",
        "காவல்",
        "சத்தியக்கடதாசி",
        "பற்றுச்சீட்டு",
        "அனுமதிப்பத்திர",
        "கடிதம்",
        "கடித உறை",
        "முத்திரை",
        "பிரதி",
    ),
}


@dataclass(frozen=True, slots=True)
class TipVocabulary:
    """Names a tip may use only if the record itself uses them."""

    record_text: str
    office_names: tuple[str, ...]
    document_names: tuple[str, ...]
    procedure_names: tuple[str, ...]


def record_text(p: Procedure, lang: Lang) -> str:
    """Every word of the record a tip may draw on (facts plus document notes)."""
    extra = [d.note.get(lang) for d in p.required_documents if d.note]
    return " ".join([_facts_text(record_facts(p, lang)), *extra])


def tip_vocabulary(p: Procedure, lang: Lang, kb: KnowledgeBase) -> TipVocabulary:
    others = [q for q in kb.procedures() if q.id != p.id]
    offices = [o.name.get(lang) for o in kb.offices()]
    offices += [office_label(t, lang) for t in OfficeType]
    return TipVocabulary(
        record_text=record_text(p, lang),
        office_names=tuple(offices),
        document_names=tuple(d.name.get(lang) for q in others for d in q.required_documents),
        procedure_names=tuple(q.name.get(lang) for q in others),
    )


def _script_ok(text: str, lang: Lang) -> bool:
    if lang is Lang.SI:
        return bool(_SINHALA.search(text))
    if lang is Lang.TA:
        return bool(_TAMIL.search(text))
    return not _SINHALA.search(text) and not _TAMIL.search(text)


def check_tip(tip: str, vocab: TipVocabulary, lang: Lang) -> GroundingResult:
    """Reject a tip that adds a number, fee, office, document or procedure the record lacks."""
    source = vocab.record_text
    source_lower = source.lower()
    lowered = tip.lower()
    problems: list[str] = sorted(_numbers(tip) - _numbers(source) - _ALWAYS_OK)
    if _CURRENCY.search(tip) and not _CURRENCY.search(source):
        problems.append("fee")

    def foreign(names: tuple[str, ...]) -> list[str]:
        return [n for n in names if n and n.lower() in lowered and n.lower() not in source_lower]

    problems += foreign(vocab.office_names)
    problems += foreign(vocab.document_names)
    problems += foreign(vocab.procedure_names)
    problems += [w for w in DOCUMENT_WORDS[lang] if w in lowered and w not in source_lower]
    if not _script_ok(tip, lang):
        problems.append(f"not in {lang.value}")
    return GroundingResult(ok=not problems, unsupported=tuple(problems))


_TEMPLATES: dict[Lang, str] = {
    Lang.EN: (
        "You can get the {procedure} through the {office}. "
        "Fee: {fee}. Usually takes {time}. Bring {n} document(s); see your checklist."
    ),
    Lang.SI: (
        "{procedure} {office} හරහා ලබා ගත හැක. "
        "ගාස්තුව: {fee}. සාමාන්‍යයෙන් {time}. ලේඛන {n}ක් රැගෙන යන්න; ඔබේ ලැයිස්තුව බලන්න."
    ),
    Lang.TA: (
        "{procedure} {office} மூலம் பெறலாம். "
        "கட்டணம்: {fee}. பொதுவாக {time}. {n} ஆவணங்களைக் கொண்டு செல்லுங்கள்; உங்கள் பட்டியலைப் பாருங்கள்."
    ),
}


def template_answer(p: Procedure, lang: Lang) -> str:
    """A fully grounded answer written only from record fields."""
    return _TEMPLATES[lang].format(
        procedure=p.name.get(lang),
        office=office_label(p.office_type, lang),
        fee=p.fee.label(lang),
        time=p.processing_time.label(lang),
        n=len(p.required_documents),
    )
