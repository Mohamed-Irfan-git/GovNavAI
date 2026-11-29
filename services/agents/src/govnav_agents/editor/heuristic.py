"""Offline drafter: a deterministic, rule-based reader for text circulars.

It is a heuristic, not an AI model, and says so in its warnings. It looks for:

* the fee: Rs. / LKR / රු. / ரூ. amounts, or "free of charge" wording,
* the processing time: "N days", "N to M working days", "within N weeks" (and the
  Sinhala / Tamil equivalents),
* required documents: the list items under a "documents" heading,
* eligibility: the first sentence about who is eligible or may apply.

Every value comes with the page number and the exact words it was read from, so the
officer can check it against the source in one click.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from govnav_agents.editor.extraction import (
    ExtractedCitation,
    ExtractedDocument,
    ExtractedText,
    ProcedureExtraction,
)

MODEL_ID = "offline-heuristic"

_SINHALA = re.compile(r"[඀-෿]")
_TAMIL = re.compile(r"[஀-௿]")
_WS = re.compile(r"\s+")

_CURRENCY = r"(?:Rs\.?|LKR|රු\.?|ரூ\.?|ரூபா)"
_AMOUNT = re.compile(rf"{_CURRENCY}\s*([0-9][0-9,]*(?:\.[0-9]{{1,2}})?)", re.IGNORECASE)
_AMOUNT_SUFFIX = re.compile(r"\b([0-9][0-9,]*)\s*(?:/=|rupees)", re.IGNORECASE)
_FEE_WORDS = re.compile(
    r"\b(?:fees?|charges?|charged|payment|payable|pay|levied|stamp)\b|ගාස්තු|ගෙවිය|ගෙවන|கட்டண|செலுத்த",
    re.IGNORECASE,
)
_FREE = re.compile(
    r"\bfree of charge\b|\bno fees?\b|\bwithout (?:any )?(?:fee|charge)\b|\bfree\b"
    r"|නොමිලේ|ගාස්තුවක් නැත|ගාස්තු රහිත|இலவச|கட்டணம் இல்லை|கட்டணமின்றி",
    re.IGNORECASE,
)

_UNIT = r"(?:working\s+|business\s+|calendar\s+)?(days?|weeks?)"
_TIME_RANGE = re.compile(rf"\b(\d{{1,3}})\s*(?:-|–|—|to)\s*(\d{{1,3}})\s*{_UNIT}\b", re.IGNORECASE)
_TIME_WITHIN = re.compile(
    rf"\b(?:within|up to|not more than|no more than|maximum of|a maximum of)\s+(\d{{1,3}})\s*{_UNIT}\b",
    re.IGNORECASE,
)
_TIME_SINGLE = re.compile(rf"\b(\d{{1,3}})\s*{_UNIT}\b", re.IGNORECASE)
_TIME_SI = re.compile(r"(?:දින|දිනක|දිනයක)\s*(\d{1,3})|(\d{1,3})\s*(?:ක්\s*)?(?:දින|සති)")
_TIME_TA = re.compile(r"(\d{1,3})\s*(?:வேலை\s*)?(நாட்கள|நாள|வாரங்கள|வார)")
_TIME_WORDS = re.compile(
    r"\b(?:process(?:ed|ing)?|issued?|issuing|within|takes?|duration|delivered|completed)\b"
    r"|නිකුත්|ලබා දෙ|කාලය|வழங்க|காலம்|எடுக்கும்",
    re.IGNORECASE,
)

# Words that say how long the office takes, as opposed to a deadline for the applicant.
_TIME_STRONG = re.compile(
    r"\b(?:process(?:ed|ing)?|issued?|issuing|delivered|completed|ready|takes?)\b"
    r"|නිකුත්|ලබා දෙ|வழங்க|எடுக்கும்",
    re.IGNORECASE,
)
_DEADLINE = re.compile(
    r"\b(?:submit\w*|lodged?|deadline|apply|must be (?:made|sent|handed)"
    r"|of the (?:event|date|birth|death|marriage))\b"
    r"|ඉදිරිපත් කළ යුතු|සමර්ප|சமர்ப்பிக்க வேண்டும்",
    re.IGNORECASE,
)
_DOC_HEADING = re.compile(
    r"\b(?:required documents|documents required|documents (?:to be |that must be |which must be )?"
    r"(?:submitted|produced|attached|furnished|brought)|documents needed|supporting documents"
    r"|following documents|documents to bring|attachments)\b"
    r"|ලියකියවිලි|ලේඛන|ஆவணங்கள",
    re.IGNORECASE,
)
_BULLET = re.compile(
    r"^\s*(?:[-•*●▪◦‣–]|\(?\d{1,2}[.)]|\(?[a-hA-H][.)]|\(?(?:i|ii|iii|iv|v|vi|vii|viii|ix|x)[.)])\s+(.+)$"
)
_ELIGIBLE = re.compile(
    r"\beligib\w*|\bentitled\b|\bqualif\w*|\bwho (?:can|may) apply\b|\b(?:can|may) apply\b"
    r"|\bapplicants? (?:must|should|shall)\b|\bpermanent(?:ly)? resid\w*"
    r"|සුදුසුකම්|ඉල්ලුම් කළ හැක|අයදුම් කළ හැක|தகுதி|விண்ணப்பிக்கலாம்",
    re.IGNORECASE,
)
_SENTENCE_END = re.compile(r"[.!?:;।]$")


@dataclass(slots=True)
class Unit:
    """A sentence-like piece of text: one line, plus any wrapped continuation lines."""

    page: int
    text: str
    bullet: str | None  # the item text when the unit is a list item


def script_lang(text: str) -> Literal["en", "si", "ta"]:
    si, ta = len(_SINHALA.findall(text)), len(_TAMIL.findall(text))
    if si > ta and si > 0:
        return "si"
    if ta > 0:
        return "ta"
    return "en"


def _text(value: str) -> ExtractedText:
    return ExtractedText.model_validate({script_lang(value): value})


def units(pages: list[str]) -> list[Unit]:
    out: list[Unit] = []
    for page_no, page in enumerate(pages, start=1):
        current: Unit | None = None
        for raw in page.splitlines():
            line = _WS.sub(" ", raw).strip()
            if not line:
                current = None
                continue
            bullet = _BULLET.match(line)
            continues = (
                current is not None
                and bullet is None
                and not _SENTENCE_END.search(current.text)
                and (line[0].islower() or line[0] in ",;(")
            )
            if continues and current is not None:
                current.text = f"{current.text} {line}"
                if current.bullet is not None:
                    current.bullet = f"{current.bullet} {line}"
                continue
            current = Unit(page=page_no, text=line, bullet=bullet.group(1).strip() if bullet else None)
            out.append(current)
    return out


def _quote(text: str, limit: int = 480) -> str:
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0]


def _clean_item(item: str) -> str:
    item = re.sub(r"\s*(?:;|,|\.)?\s*(?:and|or)?\s*$", "", item).strip()
    return item.rstrip(";,.").strip()


def _find_fee(us: list[Unit], ext: ProcedureExtraction, warnings: list[str]) -> None:
    candidates = [
        u for u in us if _FEE_WORDS.search(u.text) and (_AMOUNT.search(u.text) or _FREE.search(u.text))
    ]
    if not candidates:
        candidates = [u for u in us if _AMOUNT.search(u.text)]
    if not candidates:
        return
    u = candidates[0]
    amounts = [m.group(1) for m in _AMOUNT.finditer(u.text)] or [
        m.group(1) for m in _AMOUNT_SUFFIX.finditer(u.text)
    ]
    quote = _quote(u.text)
    if amounts:
        ext.fee_amount_lkr = int(float(amounts[0].replace(",", "")))
        ext.fee_is_free = False
        ext.citations.append(ExtractedCitation(field="fee.amountLkr", page=u.page, quote=quote))
        if len(set(amounts)) > 1:
            warnings.append(
                "fee: the fee sentence has more than one amount; the first was used. Check which one applies."
            )
    elif _FREE.search(u.text):
        ext.fee_is_free = True
        ext.fee_amount_lkr = None
        ext.citations.append(ExtractedCitation(field="fee.isFree", page=u.page, quote=quote))
    ext.fee_text = _text(quote)
    ext.citations.append(ExtractedCitation(field="fee.text", page=u.page, quote=quote))


def _days(n: str, unit: str) -> int:
    return int(n) * (7 if unit.lower().startswith(("week", "සති", "வார")) else 1)


def _find_time(us: list[Unit], ext: ProcedureExtraction) -> None:
    def match(u: Unit) -> tuple[int | None, int | None] | None:
        t = u.text
        if m := _TIME_RANGE.search(t):
            return _days(m.group(1), m.group(3)), _days(m.group(2), m.group(3))
        if m := _TIME_WITHIN.search(t):
            return None, _days(m.group(1), m.group(2))
        if m := _TIME_SINGLE.search(t):
            return None, _days(m.group(1), m.group(2))
        if m := _TIME_SI.search(t):
            n = m.group(1) or m.group(2)
            unit = "සති" if "සති" in m.group(0) else "day"
            return None, _days(n, unit)
        if m := _TIME_TA.search(t):
            return None, _days(m.group(1), m.group(2))
        return None

    def rank(u: Unit) -> int:
        if _TIME_STRONG.search(u.text):
            return 0
        return 1 if _TIME_WORDS.search(u.text) else 2

    for u in sorted(us, key=rank):  # stable: document order within a rank
        if u.bullet is not None and not _TIME_WORDS.search(u.text):
            continue  # "copy of a birth certificate issued within 6 months" is a document, not a time
        if _DEADLINE.search(u.text) and not _TIME_STRONG.search(u.text):
            continue  # "must be submitted within 14 days of the event" is the applicant's deadline
        found = match(u)
        if found is None:
            continue
        lo, hi = found
        if lo is not None and hi is not None and lo > hi:
            lo, hi = hi, lo  # "14 to 7 days"
        quote = _quote(u.text)
        ext.min_days, ext.max_days = lo, hi
        if lo is not None:
            ext.citations.append(ExtractedCitation(field="processingTime.minDays", page=u.page, quote=quote))
        ext.citations.append(ExtractedCitation(field="processingTime.maxDays", page=u.page, quote=quote))
        ext.processing_text = _text(quote)
        ext.citations.append(ExtractedCitation(field="processingTime.text", page=u.page, quote=quote))
        return


def _find_documents(us: list[Unit], ext: ProcedureExtraction) -> None:
    for i, u in enumerate(us):
        if not _DOC_HEADING.search(u.text) or u.bullet is not None or len(u.text) > 160:
            continue
        items: list[Unit] = []
        skipped = 0
        for nxt in us[i + 1 :]:
            if nxt.bullet is not None:
                items.append(nxt)
                continue
            if items or skipped >= 2:
                break
            skipped += 1  # an intro line such as "The applicant must attach:"
        if not items:
            continue
        for item in items:
            assert item.bullet is not None
            quote = _quote(_clean_item(item.bullet))
            if len(quote) < 3:
                continue
            index = len(ext.required_documents)
            ext.required_documents.append(ExtractedDocument(name=_text(quote)))
            ext.citations.append(
                ExtractedCitation(field=f"requiredDocuments[{index}]", page=item.page, quote=quote)
            )
        if ext.required_documents:
            return


def _find_eligibility(us: list[Unit], ext: ProcedureExtraction) -> None:
    for u in us:
        if len(u.text) < 25 or not _ELIGIBLE.search(u.text):
            continue
        quote = _quote(u.bullet or u.text)
        ext.eligibility = _text(quote)
        ext.citations.append(ExtractedCitation(field="eligibility", page=u.page, quote=quote))
        return


def draft_offline(pages: list[str]) -> tuple[ProcedureExtraction, list[str]]:
    """Read fee, time, documents and eligibility from page texts. Returns (extraction, warnings)."""
    us = units(pages)
    joined = " ".join(u.text for u in us)
    ext = ProcedureExtraction(source_language=script_lang(joined))
    warnings = [
        "Drafted by the offline rule-based reader, not by AI. It only looks for the fee, processing "
        "time, required documents and eligibility. Read the whole circular and check every field."
    ]
    _find_fee(us, ext, warnings)
    _find_time(us, ext)
    _find_documents(us, ext)
    _find_eligibility(us, ext)
    found = [
        label
        for label, ok in (
            ("fee", ext.fee_text is not None),
            ("processing time", ext.processing_text is not None),
            ("required documents", bool(ext.required_documents)),
            ("eligibility", ext.eligibility is not None),
        )
        if not ok
    ]
    if found:
        warnings.append(
            f"Not found in the circular: {', '.join(found)}. Fill these in by hand if they apply."
        )
    return ext, warnings
