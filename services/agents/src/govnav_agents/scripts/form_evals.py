"""Form-fill evaluation: plan and render the seeded official forms for synthetic citizens.

Each case in ``evals/form_cases.jsonl`` gives a profile, the citizen's typed inputs and the
expected status (and, where it matters, the exact value) of every field a citizen would check
on paper. The suite plans the fill, renders the PDF and measures:

- field status accuracy (auto / confirm / input / manual / officer / missing),
- field value accuracy (exact text, after whitespace normalisation),
- placement: the pen-blue ink of every filled field lands inside its own box, and no ink
  appears in a box that should stay empty.
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

import pymupdf
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from govnav_agents.forms.overlay import render_filled_pdf
from govnav_agents.forms.planner import plan_fill
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.paths import REPO_ROOT
from govnav_agents.schemas import FillStatus, FormDraft, FormMap, Lang, Profile

FORM_CASES_PATH = REPO_ROOT / "evals" / "form_cases.jsonl"
# Statuses whose value is written onto the PDF by GovNavAI.
WRITTEN = (FillStatus.AUTO, FillStatus.CONFIRM)
INK_MIN_PIXELS = 40


class FieldExpect(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: FillStatus
    value: str | None = None


class FormCase(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    id: str
    form_id: str = Field(alias="formId")
    lang: Lang
    today: dt.date
    profile: dict[str, Any]
    draft: dict[str, Any] | None = None
    inputs: dict[str, str] = Field(default_factory=dict)
    expect: dict[str, FieldExpect]


class FieldResult(BaseModel):
    case_id: str
    field_id: str
    expected: FieldExpect
    status: FillStatus
    value: str | None
    status_ok: bool
    value_ok: bool | None
    """None when the case does not pin the value."""


class FormCaseResult(BaseModel):
    case_id: str
    form_id: str
    fields: list[FieldResult]
    placed: int
    """Filled fields whose ink landed inside their own box."""
    written: int
    stray: list[str]
    """Empty boxes that received ink."""
    filled_pct: int


def load_form_cases(path: Path = FORM_CASES_PATH) -> list[FormCase]:
    cases: list[FormCase] = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            cases.append(FormCase.model_validate_json(line))
        except ValidationError as exc:
            raise ValueError(f"{path.name}:{n}: {exc}") from exc
    ids = [c.id for c in cases]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate form case ids")
    return cases


def _norm(s: str | None) -> str | None:
    return " ".join(s.split()) if s else None


def _ink_pixels(page: pymupdf.Page, form: FormMap, field_id: str) -> int:
    """Pen-blue pixels inside a field's box (the overlay writes in blue ink)."""
    b = next(f.bbox for f in form.fields if f.id == field_id)
    w, h = page.rect.width, page.rect.height
    clip = pymupdf.Rect(b.x * w, b.y * h, (b.x + b.w) * w, (b.y + b.h) * h)  # type: ignore[no-untyped-call]
    pix = page.get_pixmap(dpi=100, clip=clip)
    data, n = pix.samples, pix.n
    return sum(1 for i in range(0, len(data), n) if data[i + 2] > 90 and data[i] < 60 and data[i + 1] < 90)


def run_form_case(case: FormCase, kb: LocalKnowledgeBase) -> FormCaseResult:
    form = kb.get_form(case.form_id)
    if form is None:
        raise ValueError(f"{case.id}: unknown form {case.form_id}")
    plan = plan_fill(
        form,
        Profile.model_validate(case.profile),
        lang=case.lang,
        draft=FormDraft.model_validate(case.draft) if case.draft else None,
        inputs=case.inputs,
        today=case.today,
    )
    by_id = {f.id: f for f in plan.fields}
    unknown = set(case.expect) - set(by_id)
    if unknown:
        raise ValueError(f"{case.id}: fields not on the form: {sorted(unknown)}")

    fields = []
    for fid, exp in case.expect.items():
        got = by_id[fid]
        fields.append(
            FieldResult(
                case_id=case.id,
                field_id=fid,
                expected=exp,
                status=got.status,
                value=got.value,
                status_ok=got.status is exp.status,
                value_ok=None if exp.value is None else _norm(got.value) == _norm(exp.value),
            )
        )

    values = {f.id: f.value for f in plan.fields if f.status in WRITTEN and f.value}
    pdf = pymupdf.open(stream=render_filled_pdf(form, (REPO_ROOT / form.pdf_path).read_bytes(), values))  # type: ignore[no-untyped-call]
    placed = sum(1 for fid in values if _ink_pixels(pdf[form_page(form, fid)], form, fid) >= INK_MIN_PIXELS)
    empty = [f.id for f in form.fields if f.id not in values]
    stray = [fid for fid in empty if _ink_pixels(pdf[form_page(form, fid)], form, fid) > 0]
    return FormCaseResult(
        case_id=case.id,
        form_id=case.form_id,
        fields=fields,
        placed=placed,
        written=len(values),
        stray=stray,
        filled_pct=plan.filled_pct,
    )


def form_page(form: FormMap, field_id: str) -> int:
    return next(f.page for f in form.fields if f.id == field_id)


def run_form_suite(cases: list[FormCase], kb: LocalKnowledgeBase | None = None) -> list[FormCaseResult]:
    kb = kb or LocalKnowledgeBase()
    return [run_form_case(c, kb) for c in cases]


def summarise_forms(results: list[FormCaseResult]) -> dict[str, Any]:
    fields = [f for r in results for f in r.fields]
    pinned = [f for f in fields if f.value_ok is not None]
    written = sum(r.written for r in results)
    return {
        "cases": len(results),
        "forms": sorted({r.form_id for r in results}),
        "fieldsChecked": len(fields),
        "statusAccuracy": sum(f.status_ok for f in fields) / len(fields) if fields else None,
        "valuesChecked": len(pinned),
        "valueAccuracy": sum(bool(f.value_ok) for f in pinned) / len(pinned) if pinned else None,
        "placementAccuracy": sum(r.placed for r in results) / written if written else None,
        "strayInk": sum(len(r.stray) for r in results),
    }


def render_form_section(summary: dict[str, Any], results: list[FormCaseResult]) -> list[str]:
    def pct(v: float | None) -> str:
        return "n/a" if v is None else f"{v * 100:.1f}%"

    lines = [
        "## Form filling",
        "",
        f"{summary['cases']} synthetic citizens on {len(summary['forms'])} seeded form(s) "
        f"({', '.join(f'`{f}`' for f in summary['forms'])}), from `evals/form_cases.jsonl`.",
        "",
        "| Metric | Value | What it means |",
        "|---|---|---|",
        f"| Field status accuracy | {pct(summary['statusAccuracy'])} ({summary['fieldsChecked']} fields) "
        "| Auto / confirm / type / sign / officer / missing, as a citizen should see it. |",
        f"| Field value accuracy | {pct(summary['valueAccuracy'])} ({summary['valuesChecked']} values) "
        "| Exact text written on the form. |",
        f"| Placement | {pct(summary['placementAccuracy'])} "
        "| Ink of each filled field lands inside its box. |",
        f"| Stray ink | {summary['strayInk']} | Boxes that should stay empty but received ink. |",
        "",
    ]
    misses = [f for r in results for f in r.fields if not f.status_ok or f.value_ok is False]
    if misses:
        lines += ["| Case | Field | Expected | Got |", "|---|---|---|---|"]
        for f in misses:
            exp = f.expected.status.value + (f" `{f.expected.value}`" if f.expected.value else "")
            lines.append(f"| `{f.case_id}` | `{f.field_id}` | {exp} | {f.status.value} `{f.value or ''}` |")
        lines.append("")
    return lines


def form_payload(summary: dict[str, Any], results: list[FormCaseResult]) -> dict[str, Any]:
    return {"summary": summary, "results": [json.loads(r.model_dump_json()) for r in results]}
