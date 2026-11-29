"""checklist_agent and office_agent through the real ADK tree, driven by OfflineLlm.

These tests build their own small knowledge base (the shared synthetic procedures
plus notes, conditions and offices), so they do not depend on the seed data.
"""

from __future__ import annotations

import json
import logging
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from google.adk.events import Event

from govnav_agents.agents.delegates import (
    OFFICE_MAX_MODEL_CALLS,
    S_NEAR,
    S_OFFICE_CTX,
    build_checklist,
    make_find_offices,
    rank_offices,
)
from govnav_agents.agents.deps import Deps, build_deps
from govnav_agents.agents.facts import check_tip, tip_vocabulary
from govnav_agents.agents.service import APP_NAME, USER_ID, AskService
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.llm.offline import OfflineLlm, OfflineTurn, ToolCall
from govnav_agents.schemas import AskRequest, AskResponse, Lang
from govnav_agents.settings import Settings

INCOME = "income-certificate"
CHECKLIST_Q = "What documents do I bring for an income certificate?"
OFFICE_Q = "Where is the office for an income certificate?"
INFO_Q = "I need an income certificate for my daughter's scholarship"
# Somewhere in Ratnapura district; never logged, never stored.
NEAR = {"lat": 6.6931, "lng": 80.3125}


def _lt(en: str, si: str, ta: str) -> dict[str, str]:
    return {"en": en, "si": si, "ta": ta}


def _office(oid: str, otype: str, lat: float, lng: float, handles: list[str], name: str) -> dict[str, Any]:
    return {
        "id": oid,
        "type": otype,
        "name": _lt(name, f"{name} සි", f"{name} த"),
        "address": _lt(f"{name} road", f"{name} පාර", f"{name} வீதி"),
        "location": {"lat": lat, "lng": lng},
        "phone": "+94 45 2000000",
        "hours": [{"days": [0, 1, 2, 3, 4], "open": "08:30", "close": "16:15"}],
        "handles": handles,
        "adminArea": {"province": "Sabaragamuwa", "district": "Ratnapura"},
        "sources": [{"id": "test-office", "title": "Test", "kind": "website", "retrievedAt": "2026-11-24"}],
        "verification": {
            "status": "approved",
            "sourceRef": "test-office",
            "verifiedBy": "Test Officer",
            "verifiedAt": "2026-11-24",
            "demoData": True,
        },
    }


@pytest.fixture(scope="module")
def delegate_kb(data_dir: Path, tmp_path_factory: pytest.TempPathFactory) -> LocalKnowledgeBase:
    root = tmp_path_factory.mktemp("delegates")
    shutil.copytree(data_dir / "procedures", root / "procedures")
    path = root / "procedures" / f"{INCOME}.json"
    income = json.loads(path.read_text(encoding="utf-8"))
    income["requiredDocuments"][0]["note"] = _lt(
        "Bring the original card as well as the copy.",
        "පිටපතට අමතරව මුල් කාඩ්පතත් අරන් යන්න.",
        "நகலுடன் அசல் அட்டையையும் கொண்டு செல்லுங்கள்.",
    )
    income["requiredDocuments"].append(
        {
            "id": "salary-slip",
            "name": _lt("Salary slip", "වැටුප් පත්‍රිකාව", "சம்பளச் சீட்டு"),
            "conditional": _lt(
                "If you earn from a job",
                "ඔබ රැකියාවකින් උපයනවා නම්",
                "வேலையிலிருந்து வருமானம் பெற்றால்",
            ),
        }
    )
    path.write_text(json.dumps(income, ensure_ascii=False), encoding="utf-8")
    (root / "offices").mkdir()
    offices = [
        _office("ds-home", "DS", 6.7800, 80.3640, [INCOME], "Home Divisional Secretariat"),
        _office("gn-north", "GN", 6.8000, 80.4000, [INCOME], "North GN"),
        _office("gn-east", "GN", 6.8200, 80.4500, [INCOME], "East GN"),
        _office("gn-south", "GN", 6.6950, 80.3150, [INCOME], "South GN"),
        _office("ds-far", "DS", 7.2900, 80.6300, [INCOME], "Far Divisional Secretariat"),
        _office("rgd-home", "RGD", 6.7810, 80.3650, ["birth-certificate-copy"], "Home Registrar"),
    ]
    for o in offices:
        (root / "offices" / f"{o['id']}.json").write_text(json.dumps(o), encoding="utf-8")
    return LocalKnowledgeBase(root)


@pytest.fixture(scope="module")
def delegate_deps(delegate_kb: LocalKnowledgeBase) -> Deps:
    settings = Settings(GOVNAV_LLM_MODE="offline", GEMINI_API_KEY=None, GOVNAV_RETRIEVAL_THRESHOLD=0.45)
    return build_deps(settings, delegate_kb)


class Calls:
    """Wraps every agent's offline handler to count model calls per agent."""

    def __init__(self, service: AskService) -> None:
        self.counts: dict[str, int] = {}
        self.office_turns: list[OfflineTurn] = []
        root = service.root
        for agent in (root.router_agent, root.info_agent, root.checklist_agent):
            self._wrap(agent.name, agent.model)
        self._wrap_tools(root.office_agent.name, root.office_agent.model)

    def _model(self, model: object) -> OfflineLlm:
        assert isinstance(model, OfflineLlm)
        return model

    def _wrap(self, name: str, model: object) -> None:
        llm = self._model(model)
        inner = llm.handler
        assert inner is not None

        def counted(system: str, user: str) -> dict[str, Any]:
            self.counts[name] = self.counts.get(name, 0) + 1
            return inner(system, user)

        llm.handler = counted

    def _wrap_tools(self, name: str, model: object) -> None:
        llm = self._model(model)
        inner = llm.tool_handler
        assert inner is not None

        def counted(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
            self.counts[name] = self.counts.get(name, 0) + 1
            self.office_turns.append(turn)
            return inner(turn)

        llm.tool_handler = counted


@pytest.fixture
def service(delegate_deps: Deps) -> AskService:
    return AskService(delegate_deps)


def _labels(resp: AskResponse) -> list[str]:
    return [t.label for t in resp.trace]


def _step(resp: AskResponse, label: str) -> Any:
    return next(t for t in resp.trace if t.label == label)


# ---------------------------------------------------------------------------
# Every accepted answer: deterministic checklist and offices, no extra LLM calls
# ---------------------------------------------------------------------------


async def test_procedure_info_has_checklist_and_offices_without_extra_calls(service: AskService) -> None:
    calls = Calls(service)
    resp = await service.ask(AskRequest(message=INFO_Q))
    assert resp.card.kind == "answer"
    assert resp.intent.value == "procedure_info"
    p = service.deps.kb.get_procedure(INCOME)
    assert p is not None
    assert [i.id for i in resp.card.checklist] == [d.id for d in p.required_documents]
    assert resp.card.checklist[0].name == "NIC copy"
    assert resp.card.checklist[0].note == "Bring the original card as well as the copy."
    assert resp.card.checklist[-1].conditional == "If you earn from a job"
    assert all(i.tip is None for i in resp.card.checklist)
    # Up to 3 offices, the procedure's own office type (DS) first, the far DS after local ones.
    ids = [o.id for o in resp.card.offices]
    assert len(ids) == 3
    assert ids[0] == "ds-home"
    assert "rgd-home" not in ids
    assert all(o.distance_km is None for o in resp.card.offices)
    assert resp.card.form is None
    assert calls.counts == {"router_agent": 1, "info_agent": 1}
    assert "CHECKLIST AGENT" not in _labels(resp)
    assert "OFFICE AGENT" not in _labels(resp)


async def test_checklist_is_in_the_answer_language(service: AskService) -> None:
    resp = await service.ask(AskRequest(message="mata income certificate ekak ona"))
    assert resp.card.kind == "answer"
    assert resp.language is Lang.SI
    assert resp.card.checklist[0].name == "හැඳුනුම්පත් පිටපත"
    assert resp.card.offices[0].name.endswith("සි")


# ---------------------------------------------------------------------------
# checklist_agent
# ---------------------------------------------------------------------------


async def test_checklist_intent_adds_grounded_tips(service: AskService) -> None:
    calls = Calls(service)
    resp = await service.ask(AskRequest(message=CHECKLIST_Q))
    assert resp.card.kind == "answer"
    assert resp.intent.value == "checklist"
    tips = {i.id: i.tip for i in resp.card.checklist}
    assert tips["nic-copy"] == "Bring the original card as well as the copy."
    # Offline, a tip is only ever the record's own note: no fixed advice for conditions.
    assert tips["salary-slip"] is None
    assert tips["application"] is None
    step = _step(resp, "CHECKLIST AGENT")
    assert step.agent == "checklist_agent"
    assert step.ms >= 0
    assert step.detail == "1 grounded tip(s)"
    assert calls.counts.get("checklist_agent") == 1
    assert "office_agent" not in calls.counts


async def test_tip_guard_drops_fabricated_tips(service: AskService) -> None:
    def fabricating(system: str, user: str) -> dict[str, Any]:
        return {
            "tips": [
                {"documentId": "nic-copy", "tip": "The office charges Rs 500 to check it."},
                {"documentId": "application", "tip": "Hand it in at the Far Divisional Secretariat."},
                {"documentId": "application", "tip": "Attach your passport to it."},
                {"documentId": "not-a-document", "tip": "Bring it early."},
                {"documentId": "application", "tip": "Bring it within 30 days."},
                {"documentId": "application", "tip": "මේක ඉක්මනින් දෙන්න."},  # wrong language
                {"documentId": "salary-slip", "tip": "Ask your employer for the latest one."},
            ]
        }

    llm = service.root.checklist_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.handler = fabricating
    resp = await service.ask(AskRequest(message=CHECKLIST_Q))
    assert resp.card.kind == "answer"
    tips = {i.id: i.tip for i in resp.card.checklist}
    assert tips == {
        "nic-copy": None,
        "application": None,
        "salary-slip": "Ask your employer for the latest one.",
    }
    assert _step(resp, "CHECKLIST AGENT").detail == "1 grounded tip(s), 6 dropped by the tip guard"


async def test_failing_checklist_agent_keeps_items(service: AskService) -> None:
    def boom(system: str, user: str) -> dict[str, Any]:
        raise RuntimeError("model down")

    llm = service.root.checklist_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.handler = boom
    resp = await service.ask(AskRequest(message=CHECKLIST_Q))
    assert resp.card.kind == "answer"
    assert len(resp.card.checklist) == 3
    assert all(i.tip is None for i in resp.card.checklist)
    assert _step(resp, "CHECKLIST AGENT").detail == "failed; checklist shown without tips"


def test_offline_checklist_copies_short_notes_only() -> None:
    from govnav_agents.agents import prompts
    from govnav_agents.agents.offline_handlers import offline_checklist

    long_note = "Bring the receipt. " * 15  # longer than a tip: already shown in full
    payload = {
        "lang": "ta",
        "procedure": "x",
        "office_flow": "",
        "steps": [],
        "documents": [
            {"id": "a", "name": "A", "note": "  Bring   the original. ", "conditional": None},
            {"id": "b", "name": "B", "note": long_note, "conditional": None},
            {"id": "c", "name": "C", "note": None, "conditional": "Only if you apply online"},
        ],
    }
    out = offline_checklist(prompts.checklist_instruction(payload, "what do I bring?"), "")
    assert out == {"tips": [{"documentId": "a", "tip": "Bring the original."}]}


def test_check_tip_unit(delegate_kb: LocalKnowledgeBase) -> None:
    p = delegate_kb.get_procedure(INCOME)
    assert p is not None
    vocab = tip_vocabulary(p, Lang.EN, delegate_kb)
    assert check_tip("Bring the original card as well as the copy.", vocab, Lang.EN).ok
    assert check_tip("The fee is free; ask the Grama Niladhari first.", vocab, Lang.EN).ok
    bad = check_tip("Pay Rs 250 and bring a bank statement.", vocab, Lang.EN)
    assert not bad.ok
    assert {"250", "fee", "bank"} <= set(bad.unsupported)
    assert not check_tip("Also needed for a birth certificate copy.", vocab, Lang.EN).ok
    si_vocab = tip_vocabulary(p, Lang.SI, delegate_kb)
    assert check_tip("මුල් කාඩ්පතත් අරන් යන්න.", si_vocab, Lang.SI).ok
    assert not check_tip("ගමන් බලපත්‍රයත් අරන් යන්න.", si_vocab, Lang.SI).ok
    assert not check_tip("Bring the original card.", si_vocab, Lang.SI).ok


def test_build_checklist_is_the_record(delegate_kb: LocalKnowledgeBase) -> None:
    p = delegate_kb.get_procedure(INCOME)
    assert p is not None
    items = build_checklist(p, Lang.TA)
    assert [i.name for i in items] == [d.name.ta for d in p.required_documents]
    assert items[1].ai_can_prefill is True


# ---------------------------------------------------------------------------
# office_agent: the real ADK tool loop, offline
# ---------------------------------------------------------------------------


async def test_office_intent_runs_the_tool_loop(service: AskService) -> None:
    calls = Calls(service)
    resp = await service.ask(AskRequest(message=OFFICE_Q))
    assert resp.card.kind == "answer"
    assert resp.intent.value == "office"
    # Two model calls: one function call to find_offices, then the final answer.
    assert calls.counts.get("office_agent") == 2
    first, second = calls.office_turns
    assert first.results == ()
    assert "find_offices" in first.tools
    result = second.last("find_offices")
    assert result is not None
    tool_ids = [o["id"] for o in result["offices"]]
    assert "rgd-home" not in tool_ids
    ids = [o.id for o in resp.card.offices]
    assert ids and set(ids) <= set(tool_ids)
    assert ids == tool_ids[:3]
    step = _step(resp, "OFFICE AGENT")
    assert step.agent == "office_agent"
    assert step.detail.startswith(f"3 of {len(tool_ids)} from find_offices")
    assert "checklist_agent" not in calls.counts


async def test_office_agent_ids_must_come_from_the_tool(service: AskService) -> None:
    def picky(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
        if turn.last("find_offices") is None:
            return ToolCall("find_offices", {"procedure_id": INCOME})
        return {"officeIds": ["made-up-office", "rgd-home", "gn-east"], "reason": "picked"}

    llm = service.root.office_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.tool_handler = picky
    resp = await service.ask(AskRequest(message=OFFICE_Q))
    assert resp.card.kind == "answer"
    assert [o.id for o in resp.card.offices] == ["gn-east"]
    assert "2 not from the tool dropped" in _step(resp, "OFFICE AGENT").detail


async def test_office_agent_tool_loop_is_capped(service: AskService) -> None:
    calls = 0

    def looping(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
        nonlocal calls
        calls += 1
        return ToolCall("find_offices", {"procedure_id": INCOME})

    llm = service.root.office_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.tool_handler = looping
    resp = await service.ask(AskRequest(message=OFFICE_Q))
    assert resp.card.kind == "answer"
    assert calls == OFFICE_MAX_MODEL_CALLS
    assert resp.card.offices[0].id == "ds-home"
    assert _step(resp, "OFFICE AGENT").detail == "no valid choice; showing the verified ranking"


async def test_office_agent_invalid_answer_does_not_loop(service: AskService) -> None:
    calls = 0

    def too_many(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
        nonlocal calls
        calls += 1
        if turn.last("find_offices") is None:
            return ToolCall("find_offices", {"procedure_id": INCOME})
        return {"officeIds": ["gn-east", "gn-north", "gn-south", "ds-home"]}  # max 3: schema error

    llm = service.root.office_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.tool_handler = too_many
    resp = await service.ask(AskRequest(message=OFFICE_Q))
    assert resp.card.kind == "answer"
    assert calls <= OFFICE_MAX_MODEL_CALLS
    assert len(resp.card.offices) == 3


async def test_office_agent_without_tool_call_keeps_verified_ranking(service: AskService) -> None:
    def lazy(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
        return {"officeIds": ["gn-east"], "reason": "guessed"}

    llm = service.root.office_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.tool_handler = lazy
    resp = await service.ask(AskRequest(message=OFFICE_Q))
    assert resp.card.kind == "answer"
    assert resp.card.offices[0].id == "ds-home"
    assert _step(resp, "OFFICE AGENT").detail == "no valid choice; showing the verified ranking"


async def test_failing_office_agent_keeps_verified_ranking(service: AskService) -> None:
    def boom(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
        raise RuntimeError("model down")

    llm = service.root.office_agent.model
    assert isinstance(llm, OfflineLlm)
    llm.tool_handler = boom
    resp = await service.ask(AskRequest(message=OFFICE_Q))
    assert resp.card.kind == "answer"
    assert len(resp.card.offices) == 3


def test_find_offices_tool_rejects_other_procedures(delegate_kb: LocalKnowledgeBase) -> None:
    find_offices = make_find_offices(delegate_kb)
    out = find_offices(INCOME)
    assert out["offices"][0]["id"] == "ds-home"
    assert out["sorted_by"] == "office_type"
    assert "lat" not in json.dumps(out)
    assert find_offices("no-such-procedure")["offices"] == []

    class Ctx:
        def __init__(self) -> None:
            self.state: dict[str, Any] = {S_OFFICE_CTX: {"procedure_id": INCOME, "lang": "en"}}

    wrong = find_offices("birth-certificate-copy", tool_context=Ctx())  # type: ignore[arg-type]
    assert wrong["offices"] == []
    assert "error" in wrong


# ---------------------------------------------------------------------------
# near: sorted by distance, for this turn only, never logged or stored
# ---------------------------------------------------------------------------


def test_rank_offices_by_distance(delegate_kb: LocalKnowledgeBase) -> None:
    p = delegate_kb.get_procedure(INCOME)
    assert p is not None
    rows = rank_offices(delegate_kb, p, (NEAR["lat"], NEAR["lng"]))
    ids = [o.id for o, _ in rows]
    assert ids[0] == "gn-south"
    kms = [km for _, km in rows]
    assert kms == sorted(kms)  # type: ignore[type-var]
    assert any(o.type.value == "DS" for o, _ in rows)
    # Far from every GN office but next to the far DS: still nearest first.
    far = [o.id for o, _ in rank_offices(delegate_kb, p, (7.29, 80.63))]
    assert far[0] == "ds-far"


def _all_log_text(caplog: pytest.LogCaptureFixture) -> str:
    return "\n".join(f"{r.getMessage()} {r.args!r}" for r in caplog.records)


@pytest.mark.parametrize("message", [INFO_Q, OFFICE_Q])
async def test_near_sorts_by_distance_and_is_not_logged_or_kept(
    service: AskService, caplog: pytest.LogCaptureFixture, message: str
) -> None:
    caplog.set_level(logging.DEBUG)
    calls = Calls(service)
    resp = await service.ask(AskRequest(message=message, near=NEAR))
    assert resp.card.kind == "answer"
    offices = resp.card.offices
    assert offices[0].id == "gn-south"
    kms = [o.distance_km for o in offices]
    assert all(k is not None for k in kms)
    assert kms == sorted(k for k in kms if k is not None)

    coords = ("6.6931", "80.3125", "6.693", "80.312", "6.69", "80.31")
    text = _all_log_text(caplog)
    for coord in coords:
        assert coord not in text

    # office_agent ran with the location (sorted by distance) but never saw it: not in
    # its system prompt, its user turn, or the tool call/response it got back.
    if message == OFFICE_Q:
        assert calls.office_turns
        assert calls.office_turns[-1].last("find_offices") is not None
        assert calls.office_turns[-1].last("find_offices")["sorted_by"] == "distance"  # type: ignore[index]
        for turn in calls.office_turns:
            seen = turn.system + turn.user + json.dumps([r.response for r in turn.results])
            for coord in coords:
                assert coord not in seen

    # Not in session history, and the next turn without near has no distances.
    session = await service.sessions.get_session(
        app_name=APP_NAME, user_id=USER_ID, session_id=resp.session_id
    )
    assert session is not None
    assert S_NEAR not in session.state
    assert "turn:near" not in session.state
    stored = json.dumps([_event_state(e) for e in session.events], default=str)
    assert "6.6931" not in stored
    # Distances to known offices would place the citizen: never kept either.
    stored_cards = [s["turn:card"] for s in map(_event_state, session.events) if "turn:card" in s]
    assert stored_cards
    assert all(o["distanceKm"] is None for c in stored_cards for o in c.get("offices", []))
    assert all(o["distanceKm"] is None for o in session.state["turn:card"]["offices"])
    # ...nor the nearest-first order, nor the tool's allowed set (temp: state).
    kept_ids = [o["id"] for o in session.state["turn:card"]["offices"]]
    assert kept_ids == sorted(kept_ids)
    assert sorted(kept_ids) == sorted(o.id for o in offices)
    assert not any("office_tool" in k for k in session.state)
    assert not any("office_tool" in k for e in session.events for k in _event_state(e))
    nxt = await service.ask(AskRequest(message=message, sessionId=resp.session_id))
    assert nxt.card.kind == "answer"
    assert all(o.distance_km is None for o in nxt.card.offices)
    assert nxt.card.offices[0].id == "ds-home"


def _event_state(e: Event) -> dict[str, Any]:
    return dict(e.actions.state_delta) if e.actions and e.actions.state_delta else {}


def test_office_prompt_only_says_whether_location_was_shared(service: AskService) -> None:
    from govnav_agents.agents import prompts

    text = prompts.office_instruction(INCOME, "Income certificate", True)
    assert '"location_shared": true' in text
    assert "lat" not in text.split("<payload>")[1]


# ---------------------------------------------------------------------------
# Unchanged behaviour: declines, greetings, form extension point
# ---------------------------------------------------------------------------


async def test_decline_card_unchanged(service: AskService) -> None:
    calls = Calls(service)
    resp = await service.ask(AskRequest(message="How do I apply for a Schengen visa to Germany?"))
    assert resp.card.kind == "decline"
    dumped = resp.card.model_dump(by_alias=True)
    assert set(dumped) == {"kind", "text", "reason", "hotline", "suggestions"}
    assert "checklist_agent" not in calls.counts
    assert "office_agent" not in calls.counts
    assert "CHECKLIST AGENT" not in _labels(resp)


async def test_greeting_runs_no_delegate(service: AskService) -> None:
    calls = Calls(service)
    resp = await service.ask(AskRequest(message="hello"))
    assert resp.card.kind == "greeting"
    assert calls.counts == {"router_agent": 1}


async def test_form_intent_leaves_form_for_form_locator(service: AskService) -> None:
    calls = Calls(service)
    resp = await service.ask(AskRequest(message="Can you fill the income certificate form?"))
    assert resp.card.kind == "answer"
    assert resp.intent.value == "form"
    assert resp.card.form is None
    assert resp.card.has_form is True
    assert resp.card.checklist and resp.card.offices
    assert calls.counts == {"router_agent": 1, "info_agent": 1}


async def test_follow_up_checklist_question_continues(service: AskService) -> None:
    first = await service.ask(AskRequest(message=INFO_Q))
    assert first.card.kind == "answer"
    follow = await service.ask(AskRequest(message="what documents to bring?", sessionId=first.session_id))
    assert follow.card.kind == "answer"
    assert follow.card.procedure_id == INCOME
    assert "CHECKLIST AGENT" in _labels(follow)


# ---------------------------------------------------------------------------
# OfflineLlm tool support
# ---------------------------------------------------------------------------


def test_offline_llm_needs_exactly_one_handler() -> None:
    plain: Callable[[str, str], dict[str, Any]] = lambda s, u: {}  # noqa: E731
    with pytest.raises(ValueError):
        OfflineLlm(model="offline-x")
    with pytest.raises(ValueError):
        OfflineLlm(model="offline-x", handler=plain, tool_handler=lambda t: {})
    assert OfflineLlm(model="offline-x", tool_handler=lambda t: {}).tool_handler is not None
