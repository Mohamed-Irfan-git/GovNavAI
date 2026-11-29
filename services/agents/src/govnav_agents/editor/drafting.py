"""Turn a :class:`ProcedureExtraction` into a draft record the officer can review.

When revising, the draft starts from the live record and only the drafted facts are
overlaid, so the editor can show exactly what the circular changes. A new procedure
starts from an empty skeleton; whatever the circular does not state stays empty, and
schema validation at approval time makes the officer fill it in.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass, field
from typing import Any

from govnav_agents.editor.citations import CitationCheck
from govnav_agents.editor.extraction import ExtractedDocument, ExtractedText, ProcedureExtraction

LANGS = ("en", "si", "ta")
_INDEXED = re.compile(r"^(requiredDocuments|steps)\[(\d+)\](.*)$")
_WORD = re.compile(r"\w+", re.UNICODE)


def empty_text() -> dict[str, str]:
    return dict.fromkeys(LANGS, "")


def new_record(procedure_id: str) -> dict[str, Any]:
    """Skeleton for a procedure the knowledge base does not have yet."""
    return {
        "id": procedure_id,
        "category": None,
        "name": empty_text(),
        "summary": empty_text(),
        "synonyms": [],
        "exampleQuestions": {"en": [], "si": [], "ta": [], "singlish": [], "tanglish": []},
        "officeType": None,
        "officeFlow": empty_text(),
        "fee": {"isFree": False, "text": empty_text()},
        "processingTime": {"text": empty_text()},
        "requiredDocuments": [],
        "steps": [],
        "formIds": [],
        "sources": [],
        "fieldSources": {},
    }


def localized(value: ExtractedText | None) -> dict[str, str] | None:
    if value is None:
        return None
    out = {lang: (getattr(value, lang) or "").strip() for lang in LANGS}
    return out if any(out.values()) else None


def fee_short(amount: int | None, is_free: bool) -> dict[str, str] | None:
    if is_free:
        return {"en": "Free", "si": "නොමිලේ", "ta": "இலவசம்"}
    if amount is None:
        return None
    return {"en": f"Rs {amount:,}", "si": f"රු. {amount:,}", "ta": f"ரூ. {amount:,}"}


def time_short(lo: int | None, hi: int | None) -> dict[str, str] | None:
    if hi is None:
        return None
    unit = "day" if hi == 1 else "days"
    if lo is not None and lo != hi:
        return {"en": f"{lo}–{hi} days", "si": f"දින {lo}–{hi}", "ta": f"{lo}–{hi} நாட்கள்"}
    if lo == hi:
        return {"en": f"{hi} {unit}", "si": f"දින {hi}", "ta": f"{hi} நாட்கள்"}
    return {"en": f"Up to {hi} {unit}", "si": f"දින {hi}ක් දක්වා", "ta": f"{hi} நாள் வரை"}


def _slug(text: str, used: set[str], fallback: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40].strip("-")
    if len(base) < 2:
        base = fallback
    slug, n = base, 2
    while slug in used:
        slug = f"{base}-{n}"
        n += 1
    used.add(slug)
    return slug


def _words(text: str) -> set[str]:
    return {w.casefold() for w in _WORD.findall(text) if len(w) > 2}


def _similar(a: str, b: str) -> float:
    wa, wb = _words(a), _words(b)
    if not wa or not wb:
        return 0.0
    return len(wa & wb) / min(len(wa), len(wb))


def _doc_text(doc: ExtractedDocument) -> str:
    return " ".join(v for v in (doc.name.en, doc.name.si, doc.name.ta) if v)


def _live_doc_text(doc: dict[str, Any]) -> str:
    name = doc.get("name") or {}
    return " ".join(str(name.get(lang) or "") for lang in LANGS)


@dataclass(slots=True)
class BuiltDraft:
    record: dict[str, Any]
    citations: list[CitationCheck]
    drafted_paths: list[str]
    warnings: list[str] = field(default_factory=list)
    text_paths: list[str] = field(default_factory=list)
    """Drafted localized-text paths, checked for missing translations."""


def build_record(
    base: dict[str, Any] | None,
    procedure_id: str,
    ext: ProcedureExtraction,
    citations: list[CitationCheck],
    *,
    ai_translated: bool,
) -> BuiltDraft:
    revising = base is not None
    record = copy.deepcopy(base) if base is not None else new_record(procedure_id)
    record["id"] = procedure_id
    paths: list[str] = []
    text_paths: list[str] = []
    warnings: list[str] = []

    def put_text(key: str, value: ExtractedText | None, path: str | None = None) -> None:
        lt = localized(value)
        if lt is None:
            return
        record[key] = lt
        paths.append(path or key)
        text_paths.append(path or key)

    if not revising:
        put_text("name", ext.name)
        put_text("summary", ext.summary)
    if ext.office_type:
        record["officeType"] = ext.office_type
        paths.append("officeType")
    put_text("officeFlow", ext.office_flow)

    # -- fee --------------------------------------------------------------------
    if ext.fee_text is not None or ext.fee_amount_lkr is not None or ext.fee_is_free is not None:
        fee = dict(record.get("fee") or {"isFree": False, "text": empty_text()})
        if ext.fee_is_free:
            fee["isFree"] = True
            fee.pop("amountLkr", None)
            paths.append("fee.isFree")
        elif ext.fee_amount_lkr is not None:
            fee["amountLkr"] = ext.fee_amount_lkr
            fee["isFree"] = False
            paths.append("fee.amountLkr")
        if (lt := localized(ext.fee_text)) is not None:
            fee["text"] = lt
            paths.append("fee.text")
            text_paths.append("fee.text")
        short = fee_short(fee.get("amountLkr"), bool(fee.get("isFree")))
        if short is not None:
            fee["short"] = short
        elif fee.pop("short", None) is not None:
            warnings.append(
                "fee.short: the old card label was removed because the fee changed; write a new one."
            )
        record["fee"] = fee

    # -- processing time ----------------------------------------------------------
    if ext.processing_text is not None or ext.max_days is not None:
        pt = dict(record.get("processingTime") or {"text": empty_text()})
        if ext.max_days is not None:
            lo, hi = ext.min_days, ext.max_days
            if lo is not None and lo > hi:
                lo, hi = hi, lo  # a reversed range ("14 to 7 days")
            pt["maxDays"] = hi
            paths.append("processingTime.maxDays")
            if lo is not None:
                pt["minDays"] = lo
                paths.append("processingTime.minDays")
            else:
                pt.pop("minDays", None)
        if (lt := localized(ext.processing_text)) is not None:
            pt["text"] = lt
            paths.append("processingTime.text")
            text_paths.append("processingTime.text")
        short = time_short(pt.get("minDays"), pt.get("maxDays"))
        if short is not None:
            pt["short"] = short
        record["processingTime"] = pt

    # -- required documents -------------------------------------------------------
    doc_map: dict[int, int] = {}
    if ext.required_documents:
        live_docs: list[dict[str, Any]] = list(record.get("requiredDocuments") or [])
        used_ids = {str(d.get("id")) for d in live_docs}
        matched: set[int] = set()
        final: list[dict[str, Any]] = []
        for i, doc in enumerate(ext.required_documents):
            text = _doc_text(doc)
            best, best_score = None, 0.0
            for j, live in enumerate(live_docs):
                if j in matched:
                    continue
                score = _similar(text, _live_doc_text(live))
                if score > best_score:
                    best, best_score = j, score
            if best is not None and best_score >= 0.6:
                matched.add(best)
                final.append(live_docs[best])
                doc_map[i] = len(final) - 1
                continue
            name = localized(doc.name) or empty_text()
            new_doc: dict[str, Any] = {
                "id": _slug(doc.name.en or "", used_ids, f"document-{len(used_ids) + 1}"),
                "name": name,
                "aiCanPrefill": False,
            }
            for key in ("note", "conditional"):
                if (lt := localized(getattr(doc, key))) is not None:
                    new_doc[key] = lt
            final.append(new_doc)
            doc_map[i] = len(final) - 1
            text_paths.append(f"requiredDocuments[{doc_map[i]}].name")
        leftovers = [d for j, d in enumerate(live_docs) if j not in matched]
        if leftovers:
            names = "; ".join(str((d.get("name") or {}).get("en") or d.get("id")) for d in leftovers)
            warnings.append(
                f"requiredDocuments: {len(leftovers)} document(s) in the live record are not in the "
                f"circular ({names}). They were kept at the end of the list; remove any that no longer apply."
            )
        record["requiredDocuments"] = final + leftovers
        paths += [f"requiredDocuments[{doc_map[i]}]" for i in range(len(ext.required_documents))]

    put_text("eligibility", ext.eligibility)

    step_map: dict[int, int] = {}  # model's step index -> index in the record (empty steps dropped)
    if ext.steps:
        steps: list[Any] = []
        for i, s in enumerate(ext.steps):
            if (lt := localized(s)) is not None:
                step_map[i] = len(steps)
                steps.append(lt)
        record["steps"] = steps
        for i in range(len(steps)):
            paths.append(f"steps[{i}]")
            text_paths.append(f"steps[{i}]")

    # -- citations on final record paths ------------------------------------------
    final_citations: list[CitationCheck] = []
    for c in citations:
        m = _INDEXED.match(c.field)
        if m and m.group(1) == "requiredDocuments":
            idx = doc_map.get(int(m.group(2)))
            if idx is None:
                continue
            final_citations.append(
                CitationCheck(field=f"requiredDocuments[{idx}]{m.group(3)}", page=c.page, quote=c.quote)
            )
        elif m:
            idx = step_map.get(int(m.group(2)))
            if idx is None:
                continue
            final_citations.append(
                CitationCheck(field=f"steps[{idx}]{m.group(3)}", page=c.page, quote=c.quote)
            )
        elif revising and c.field in ("name", "summary"):
            continue  # the plain-language name and summary are kept when revising
        else:
            final_citations.append(c)

    # -- translations ----------------------------------------------------------------
    missing: list[str] = []
    translated = False
    source_lang = ext.source_language
    for path in text_paths:
        value = _get(record, path)
        if not isinstance(value, dict):
            continue
        gaps = [lang for lang in LANGS if not str(value.get(lang) or "").strip()]
        if gaps:
            missing.append(f"{path} ({', '.join(gaps)})")
        if ai_translated and any(value.get(lang) for lang in LANGS if lang != source_lang):
            translated = True
    if missing:
        warnings.append("Write the missing translations before approving: " + "; ".join(missing) + ".")
    if translated:
        warnings.append(
            "Text in languages other than the circular's own was drafted by AI. "
            "Check every translation for meaning and plain wording before approving."
        )
    return BuiltDraft(
        record=record,
        citations=final_citations,
        drafted_paths=paths,
        warnings=warnings,
        text_paths=text_paths,
    )


def _get(record: dict[str, Any], path: str) -> Any:
    node: Any = record
    for part in re.findall(r"[^.\[\]]+", path):
        if isinstance(node, list):
            i = int(part)
            node = node[i] if i < len(node) else None
        elif isinstance(node, dict):
            node = node.get(part)
        else:
            return None
    return node
