"""The evaluation suite itself: case file integrity and a regression floor on the seed knowledge base."""

from __future__ import annotations

import datetime as dt

import pytest

from govnav_agents.agents.deps import build_deps
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.scripts.form_evals import load_form_cases, run_form_suite, summarise_forms
from govnav_agents.scripts.run_evals import (
    VARIETIES,
    Case,
    load_cases,
    render_report,
    run_suite,
    summarise,
)
from govnav_agents.settings import Settings


@pytest.fixture(scope="module")
def cases() -> list[Case]:
    return load_cases()


def test_case_file_is_valid_and_covers_every_procedure_in_every_variety(cases: list[Case]) -> None:
    assert len(cases) >= 60
    kb = LocalKnowledgeBase()
    known = {p.id for p in kb.procedures()}
    expected_ids = {
        t.expect.procedure_id for c in cases for _, t in c.checked if t.expect and t.expect.procedure_id
    }
    assert expected_ids <= known, expected_ids - known
    covered = {
        (t.expect.procedure_id, t.expect.variety.value)
        for c in cases
        for _, t in c.checked
        if t.expect and t.expect.procedure_id and t.expect.variety
    }
    missing = {(p, v) for p in known for v in VARIETIES} - covered
    assert not missing, sorted(missing)
    assert sum(1 for c in cases if c.checked[0][1].expect and c.checked[0][1].expect.kind == "decline") >= 10


def test_cases_are_paraphrases_not_indexed_examples(cases: list[Case]) -> None:
    """Scoring the retriever on its own index would only measure recall of seen text."""
    indexed = {
        q.strip().lower() for p in LocalKnowledgeBase().procedures() for q in p.example_questions.all()
    }
    copied = [c.id for c in cases for t in c.turns if t.message.strip().lower() in indexed]
    assert not copied, copied


async def test_offline_suite_regression_floor(cases: list[Case]) -> None:
    deps = build_deps(Settings(GOVNAV_LLM_MODE="offline"))
    results = await run_suite(deps, cases)
    s = summarise(results)
    # What holds offline; evals/REPORT.md tracks the rest. The one known wrong answer is
    # "government pension" (needs the Gemini router's semantics; see D-030).
    assert s["wrongAnswers"] <= 1
    for tag in ("paraphrase", "follow-up", "ambiguous", "holdout"):
        assert s["byTag"][tag]["wrongAnswers"] == 0, tag
    assert s["languageAccuracy"] == 1.0
    assert s["varietyAccuracy"] == 1.0
    assert s["groundedRate"] == 1.0
    assert s["answerAccuracy"] is not None and s["answerAccuracy"] >= 0.95
    assert s["declineRecall"] is not None and s["declineRecall"] >= 0.9
    report = render_report(s, results, deps.mode, dt.date(2026, 11, 28))
    assert "## Headline" in report and "Wrong answers" in report


def test_form_fill_suite_on_seeded_forms() -> None:
    s = summarise_forms(run_form_suite(load_form_cases()))
    assert s["cases"] >= 5
    assert s["statusAccuracy"] == 1.0
    assert s["valueAccuracy"] == 1.0
    assert s["placementAccuracy"] == 1.0
    assert s["strayInk"] == 0
