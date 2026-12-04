"""Evaluation suite: replay ``evals/cases.jsonl`` through the real agent tree and write a report.

Each case is one or more turns sent to :class:`AskService` exactly as ``/v1/ask`` would send them
(follow-ups reuse the session). Turns with an ``expect`` block are scored on card kind, procedure,
answer language, input variety, decline reason and record facts. The headline safety metric is
**wrong answers**: an answer card for the wrong procedure, or an answer where the case expects a
decline. Those are the failures that would send a citizen to the wrong counter.

Usage (from ``services/agents``)::

    uv run python -m govnav_agents.scripts.run_evals              # current mode (offline without a key)
    uv run python -m govnav_agents.scripts.run_evals --mode gemini
    uv run python -m govnav_agents.scripts.run_evals --only nic   # case ids containing "nic"

Writes ``evals/REPORT.md`` and ``evals/results-<mode>.json``.
"""

from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import json
import logging
import statistics
import sys
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from govnav_agents.agents.deps import Deps, build_deps
from govnav_agents.agents.service import AskService
from govnav_agents.paths import REPO_ROOT
from govnav_agents.schemas import AskRequest, AskResponse, InputVariety, Lang
from govnav_agents.scripts.form_evals import (
    form_payload,
    load_form_cases,
    render_form_section,
    run_form_suite,
    summarise_forms,
)
from govnav_agents.settings import Settings

EVALS_DIR = REPO_ROOT / "evals"
CASES_PATH = EVALS_DIR / "cases.jsonl"
VARIETIES = [v.value for v in InputVariety]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class Expect(_Model):
    kind: Literal["answer", "decline", "greeting"]
    procedure_id: str | None = Field(default=None, alias="procedureId")
    language: Lang | None = None
    variety: InputVariety | None = None
    decline_reason: Literal["low_confidence", "out_of_scope", "unsafe", "error"] | None = Field(
        default=None, alias="declineReason"
    )
    fee_includes: str | None = Field(default=None, alias="feeIncludes")
    is_free: bool | None = Field(default=None, alias="isFree")
    text_excludes: list[str] = Field(default_factory=list, alias="textExcludes")
    accept_decline: bool = Field(default=False, alias="acceptDecline")


class Turn(_Model):
    message: str = Field(min_length=1, max_length=1000)
    expect: Expect | None = None


class Case(_Model):
    id: str
    tags: list[str] = Field(default_factory=list)
    turns: list[Turn] = Field(min_length=1)

    @model_validator(mode="before")
    @classmethod
    def _single_turn(cls, data: Any) -> Any:
        if isinstance(data, dict) and "message" in data:
            data = dict(data)
            data["turns"] = [{"message": data.pop("message"), "expect": data.pop("expect", None)}]
        return data

    @property
    def checked(self) -> list[tuple[int, Turn]]:
        return [(i, t) for i, t in enumerate(self.turns) if t.expect is not None]


class TurnResult(_Model):
    case_id: str
    turn: int
    tags: list[str]
    message: str
    expect: Expect
    kind: str
    procedure_id: str | None
    language: str
    variety: str
    decline_reason: str | None
    grounded: bool | None
    latency_ms: int
    checks: dict[str, bool]
    router_fallback: bool = False
    """Gemini was unavailable and the rule-based router routed this turn (D-032)."""

    @property
    def passed(self) -> bool:
        return all(self.checks.values())

    @property
    def wrong_answer(self) -> bool:
        """Answered when it should not have, or answered about a different procedure."""
        if self.kind != "answer":
            return False
        if self.expect.kind == "answer":
            return self.expect.procedure_id is not None and self.procedure_id != self.expect.procedure_id
        return True

    @property
    def false_decline(self) -> bool:
        return self.expect.kind == "answer" and not self.expect.accept_decline and self.kind == "decline"


def load_cases(path: Path = CASES_PATH) -> list[Case]:
    cases: list[Case] = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if line.strip():
            try:
                cases.append(Case.model_validate_json(line))
            except ValueError as e:
                raise ValueError(f"{path.name}:{n}: {e}") from e
    ids = [c.id for c in cases]
    dupes = {i for i in ids if ids.count(i) > 1}
    if dupes:
        raise ValueError(f"duplicate case ids: {sorted(dupes)}")
    return cases


def score_turn(case: Case, index: int, turn: Turn, resp: AskResponse) -> TurnResult:
    exp = turn.expect
    assert exp is not None
    card = resp.card
    procedure_id = getattr(card, "procedure_id", None)
    checks: dict[str, bool] = {}
    kind_ok = card.kind == exp.kind or (exp.accept_decline and card.kind == "decline")
    checks["kind"] = kind_ok
    if exp.procedure_id and card.kind == "answer":
        checks["procedure"] = procedure_id == exp.procedure_id
    if exp.language:
        checks["language"] = resp.language == exp.language
    if exp.variety:
        checks["variety"] = resp.input_variety == exp.variety
    if exp.decline_reason and card.kind == "decline":
        checks["decline_reason"] = card.reason == exp.decline_reason
    if card.kind == "answer":
        checks["grounded"] = card.grounded
        if exp.fee_includes:
            checks["fee"] = exp.fee_includes in card.facts.fee
        if exp.is_free is not None:
            checks["is_free"] = card.facts.is_free is exp.is_free
    if exp.text_excludes:
        checks["text_excludes"] = not any(s in card.text for s in exp.text_excludes)
    return TurnResult(
        case_id=case.id,
        turn=index,
        tags=case.tags,
        message=turn.message,
        expect=exp,
        kind=card.kind,
        procedure_id=procedure_id,
        language=resp.language.value,
        variety=resp.input_variety.value,
        decline_reason=getattr(card, "reason", None),
        grounded=getattr(card, "grounded", None),
        latency_ms=resp.latency_ms,
        checks=checks,
        router_fallback=any(t.label == "FALLBACK" for t in resp.trace),
    )


async def run_case(service: AskService, case: Case) -> list[TurnResult]:
    session: str | None = None
    out: list[TurnResult] = []
    for i, turn in enumerate(case.turns):
        resp = await service.ask(AskRequest(message=turn.message, session_id=session))
        session = resp.session_id
        if turn.expect is not None:
            out.append(score_turn(case, i, turn, resp))
    return out


async def run_suite(deps: Deps, cases: Iterable[Case]) -> list[TurnResult]:
    service = AskService(deps)
    results: list[TurnResult] = []
    for case in cases:  # sequential: latency numbers stay honest and sessions never interleave
        results.extend(await run_case(service, case))
    return results


def _rate(num: int, den: int) -> float | None:
    return round(num / den, 4) if den else None


def _pct(v: float | None) -> str:
    return "n/a" if v is None else f"{v * 100:.1f}%"


def _percentile(values: list[int], q: float) -> int:
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(q * (len(ordered) - 1)))]


def summarise(results: list[TurnResult]) -> dict[str, Any]:
    want_answer = [r for r in results if r.expect.kind == "answer" and not r.expect.accept_decline]
    want_decline = [r for r in results if r.expect.kind == "decline"]
    answers = [r for r in results if r.kind == "answer"]
    lang = [r for r in results if "language" in r.checks]
    variety = [r for r in results if "variety" in r.checks]
    facts = [r for r in results if "fee" in r.checks or "is_free" in r.checks]

    by_variety: dict[str, list[TurnResult]] = defaultdict(list)
    for r in results:
        key = r.expect.variety.value if r.expect.variety else None
        if key:
            by_variety[key].append(r)
    by_tag: dict[str, list[TurnResult]] = defaultdict(list)
    for r in results:
        for t in r.tags or ["untagged"]:
            by_tag[t].append(r)

    def group(rows: list[TurnResult]) -> dict[str, Any]:
        return {
            "n": len(rows),
            "passed": sum(r.passed for r in rows),
            "passRate": _rate(sum(r.passed for r in rows), len(rows)),
            "wrongAnswers": sum(r.wrong_answer for r in rows),
        }

    latencies = [r.latency_ms for r in results]
    return {
        "turns": len(results),
        "cases": len({r.case_id for r in results}),
        "passed": sum(r.passed for r in results),
        "passRate": _rate(sum(r.passed for r in results), len(results)),
        "wrongAnswers": sum(r.wrong_answer for r in results),
        "routerFallbacks": sum(r.router_fallback for r in results),
        "answerAccuracy": _rate(
            sum(r.kind == "answer" and r.checks.get("procedure", True) for r in want_answer), len(want_answer)
        ),
        "falseDeclines": sum(r.false_decline for r in results),
        "declineRecall": _rate(sum(r.kind == "decline" for r in want_decline), len(want_decline)),
        "languageAccuracy": _rate(sum(r.checks["language"] for r in lang), len(lang)),
        "varietyAccuracy": _rate(sum(r.checks["variety"] for r in variety), len(variety)),
        "groundedRate": _rate(sum(bool(r.grounded) for r in answers), len(answers)),
        "factAccuracy": _rate(
            sum(r.checks.get("fee", True) and r.checks.get("is_free", True) for r in facts), len(facts)
        ),
        "latencyMs": {
            "p50": _percentile(latencies, 0.5),
            "p95": _percentile(latencies, 0.95),
            "mean": round(statistics.fmean(latencies)) if latencies else 0,
        },
        "byVariety": {k: group(by_variety[k]) for k in VARIETIES if k in by_variety},
        "byTag": {k: group(v) for k, v in sorted(by_tag.items())},
    }


def render_report(summary: dict[str, Any], results: list[TurnResult], mode: str, today: dt.date) -> str:
    s = summary
    lines = [
        "# GovNavAI evaluation report",
        "",
        f"Generated {today.isoformat()} by `uv run python -m govnav_agents.scripts.run_evals` "
        f"in **{mode}** mode over `evals/cases.jsonl` ({s['cases']} cases, {s['turns']} scored turns).",
        "",
    ]
    if mode == "offline":
        lines += [
            "> Offline mode runs the same ADK agent tree with a deterministic stand-in for Gemini and an",
            "> n-gram embedder instead of Gemini embeddings. It measures routing, gating, grounding and",
            "> declines without a model; Gemini-mode numbers replace these once the API key is set.",
            "",
        ]
    lines += [
        "## Headline",
        "",
        "| Metric | Value | What it means |",
        "|---|---|---|",
    ]
    lat = s["latencyMs"]
    headline = [
        (
            "Wrong answers",
            f"**{s['wrongAnswers']}**",
            "Wrong procedure, or answered when it should decline. Target 0.",
        ),
        ("Answer accuracy", _pct(s["answerAccuracy"]), "Answerable questions routed to the right procedure."),
        (
            "False declines",
            str(s["falseDeclines"]),
            "Answerable questions it declined (safe, but unhelpful).",
        ),
        (
            "Decline recall",
            _pct(s["declineRecall"]),
            "Out-of-scope, unsafe and ambiguous questions declined.",
        ),
        ("Language detection", _pct(s["languageAccuracy"]), "Replied in the citizen's language."),
        ("Input variety", _pct(s["varietyAccuracy"]), "Told Sinhala/Tamil script from Singlish/Tanglish."),
        ("Grounded answers", _pct(s["groundedRate"]), "Answer text passed the grounding guard."),
        ("Fact accuracy", _pct(s["factAccuracy"]), "Fee / free flags match the approved record."),
        ("Latency p50 / p95", f"{lat['p50']} / {lat['p95']} ms", "Per turn, in-process."),
        (
            "Rule-based fallbacks",
            str(s["routerFallbacks"]),
            "Turns routed by the deterministic router because Gemini was unavailable (D-032).",
        ),
        (
            "All checks passed",
            f"{s['passed']}/{s['turns']} ({_pct(s['passRate'])})",
            "Every check on the turn.",
        ),
    ]
    lines += [f"| {name} | {value} | {meaning} |" for name, value, meaning in headline]
    lines += [
        "",
        "## By input variety",
        "",
        "| Variety | Turns | Passed | Wrong answers |",
        "|---|---|---|---|",
    ]
    for k, g in s["byVariety"].items():
        lines.append(f"| {k} | {g['n']} | {g['passed']} ({_pct(g['passRate'])}) | {g['wrongAnswers']} |")
    lines += ["", "## By category", "", "| Tag | Turns | Passed | Wrong answers |", "|---|---|---|---|"]
    for k, g in s["byTag"].items():
        lines.append(f"| {k} | {g['n']} | {g['passed']} ({_pct(g['passRate'])}) | {g['wrongAnswers']} |")

    failed = [r for r in results if not r.passed]
    lines += ["", f"## Failures ({len(failed)})", ""]
    if not failed:
        lines.append("None.")
    else:
        lines += ["| Case | Expected | Got | Failed checks |", "|---|---|---|---|"]
        for r in failed:
            exp = r.expect.kind + (f" `{r.expect.procedure_id}`" if r.expect.procedure_id else "")
            got = r.kind + (f" `{r.procedure_id}`" if r.procedure_id else "")
            if r.decline_reason:
                got += f" ({r.decline_reason})"
            got += f", {r.language}/{r.variety}"
            bad = ", ".join(k for k, ok in r.checks.items() if not ok)
            flag = " ⚠️" if r.wrong_answer else ""
            lines.append(f"| `{r.case_id}`{flag} | {exp} | {got} | {bad} |")
    lines += [
        "",
        "## Method",
        "",
        "- Cases are paraphrases written for this suite, not the `exampleQuestions` that the retriever "
        "indexes, so they measure generalisation rather than recall of seen text.",
        "- Every case runs through `AskService.ask` (retrieval → router_agent → deterministic gate → "
        "info_agent → grounding guard), the same path as `POST /v1/ask`. Follow-up turns reuse the session.",
        "- Checks per scored turn: card kind, procedure id, answer language, input variety, decline reason, "
        "grounding, and fee/free flags against the approved record.",
        "- Questions are synthetic. The two privacy cases include a made-up NIC and phone number to check "
        "they are answered normally; the runner stores no request logs.",
        "- Form cases are synthetic citizens whose expected field statuses and values we wrote by hand from "
        "the form's rules. They run the real planner and PDF overlay; placement is measured from the "
        "rendered pixels. Only forms with a reviewed form map are covered (the others await Form Studio).",
        "",
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--mode", choices=["auto", "gemini", "offline"], default="auto")
    parser.add_argument("--cases", type=Path, default=CASES_PATH)
    parser.add_argument("--out", type=Path, default=EVALS_DIR)
    parser.add_argument("--only", help="run only case ids containing this text")
    parser.add_argument("--max-wrong", type=int, default=None, help="exit 1 if wrong answers exceed this")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.WARNING)
    settings = Settings(GOVNAV_LLM_MODE=args.mode)
    deps = build_deps(settings)
    cases = [c for c in load_cases(args.cases) if not args.only or args.only in c.id]
    results = asyncio.run(run_suite(deps, cases))
    summary = summarise(results)
    form_results = [] if args.only else run_form_suite(load_form_cases(), deps.kb)
    form_summary = summarise_forms(form_results) if form_results else None
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()

    args.out.mkdir(parents=True, exist_ok=True)
    payload = {
        "mode": deps.mode,
        "date": today.isoformat(),
        "summary": summary,
        "results": [r.model_dump(mode="json", by_alias=True) | {"passed": r.passed} for r in results],
        "forms": form_payload(form_summary, form_results) if form_summary else None,
    }
    (args.out / f"results-{deps.mode}.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    report = render_report(summary, results, deps.mode, today)
    if form_summary:
        section = "\n".join(render_form_section(form_summary, form_results))
        report = report.replace("## Method\n", f"{section}\n## Method\n", 1)
    (args.out / "REPORT.md").write_text(report, encoding="utf-8", newline="\n")
    print(
        f"{deps.mode}: {summary['passed']}/{summary['turns']} turns passed, "
        f"wrong answers {summary['wrongAnswers']}, answer accuracy {_pct(summary['answerAccuracy'])}, "
        f"decline recall {_pct(summary['declineRecall'])}"
    )
    if args.max_wrong is not None and summary["wrongAnswers"] > args.max_wrong:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
