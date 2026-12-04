"""The GovNavAI ADK agent tree.

``govnav_root`` (custom BaseAgent) owns the control flow, so that every LLM step
sits between deterministic gates::

    retrieve ─▶ router_agent ─▶ GATE ─┬─▶ info_agent ─▶ grounding guard ──────────┐
                                      │   checklist (record) + offices (KB rank) ───┤
                                      │   intent=checklist: checklist_agent ─▶ tip guard
                                      │   intent=office:    office_agent ⇄ find_offices ─▶ subset gate
                                      │   intent=form:      form_locator_agent (extension point)
                                      │                                             └─▶ answer card
                                      ├─▶ greeting
                                      └─▶ honest decline (logged as a knowledge-base gap)

The checklist and the office chips are always built deterministically from KB
records. The LLM delegates run only for the intent that needs them, so a plain
procedure question costs no extra model calls. form_fill_agent lives in the form
pipeline (``govnav_agents.forms``), outside the chat turn.
"""

from __future__ import annotations

import logging
import time
from collections.abc import AsyncGenerator
from typing import Any, ClassVar

from google.adk.agents import BaseAgent, LlmAgent
from google.adk.agents.invocation_context import InvocationContext
from google.adk.agents.readonly_context import ReadonlyContext
from google.adk.events import Event, EventActions
from google.adk.models.base_llm import BaseLlm
from google.adk.tools.function_tool import FunctionTool
from google.genai import types
from pydantic import ConfigDict, ValidationError

from govnav_agents.agents import prompts
from govnav_agents.agents.delegates import (
    S_CHECKLIST,
    S_NEAR,
    S_OFFICE_CALLS,
    S_OFFICE_CHOICE,
    S_OFFICE_CTX,
    S_OFFICE_TOOL,
    S_TIPS,
    build_checklist,
    checklist_payload,
    chips_for_ids,
    make_find_offices,
    near_tuple,
    office_call_budget,
    office_chips,
    without_distances,
)
from govnav_agents.agents.deps import Deps
from govnav_agents.agents.facts import (
    check_grounding,
    check_tip,
    record_facts,
    template_answer,
    tip_vocabulary,
)
from govnav_agents.agents.handoffs import ChecklistTips, OfficeChoice
from govnav_agents.agents.labels import DECLINE_TEXT, GREETING_TEXT, office_label
from govnav_agents.agents.offline_handlers import (
    offline_checklist,
    offline_info,
    offline_office,
    offline_route,
)
from govnav_agents.llm.adk import gemini_model, generation_config
from govnav_agents.llm.models import MODELS
from govnav_agents.llm.offline import Handler, OfflineLlm, ToolHandler
from govnav_agents.llm.schema import for_gemini
from govnav_agents.retrieval.hybrid import NOVELTY_LIMIT
from govnav_agents.schemas import (
    AnswerCard,
    Candidate,
    ChecklistItem,
    DeclineCard,
    FactCard,
    FormChip,
    GreetingCard,
    InfoAnswer,
    InputVariety,
    Intent,
    Lang,
    OfficeChip,
    Procedure,
    RouteDecision,
    SourceChip,
    TraceStep,
)
from govnav_agents.sl.formats import redact
from govnav_agents.sl.language import detect_language

log = logging.getLogger(__name__)

# Gate: a procedure named by a distinctive word may pass at 85% of the retrieval
# threshold when it leads the runner-up by at least this much (see D-030).
NAMED_THRESHOLD_FACTOR = 0.85
NAMED_MARGIN = 0.05

# Session-state keys. "turn:*" keys are overwritten every turn; the API reads the
# card/trace/meta from the final event's state delta. Sessions live in memory only.
S_QUERY = "turn:query"
S_CANDIDATES = "turn:candidates"
S_CURRENT = "current_procedure"
S_ROUTE = "turn:route"
S_INFO = "turn:info"
S_FACTS = "turn:facts"
S_CARD = "turn:card"
S_TRACE = "turn:trace"
S_META = "turn:meta"


def _config(deps: Deps, temperature: float) -> types.GenerateContentConfig:
    return generation_config(temperature, deps.settings.gemini_timeout_s)


def _model(deps: Deps, model_id: str, handler: Handler) -> str | BaseLlm:
    if deps.mode == "gemini":
        return gemini_model(model_id)
    return OfflineLlm(model=f"offline-{getattr(handler, '__name__', 'handler')}", handler=handler)


def _tool_model(deps: Deps, model_id: str, handler: ToolHandler) -> str | BaseLlm:
    """Like :func:`_model`, for an agent with tools (offline: ADK's real tool loop)."""
    if deps.mode == "gemini":
        return gemini_model(model_id)
    return OfflineLlm(model=f"offline-{getattr(handler, '__name__', 'tools')}", tool_handler=handler)


def _checklist_instruction(ctx: ReadonlyContext) -> str:
    return prompts.checklist_instruction(ctx.state.get(S_CHECKLIST) or {}, ctx.state.get(S_QUERY, ""))


def _office_instruction(ctx: ReadonlyContext) -> str:
    office_ctx = ctx.state.get(S_OFFICE_CTX) or {}
    return prompts.office_instruction(
        office_ctx.get("procedure_id", ""),
        office_ctx.get("procedure", ""),
        bool(office_ctx.get("location_shared")),
    )


def _router_instruction(ctx: ReadonlyContext) -> str:
    return prompts.router_instruction(ctx.state.get(S_CANDIDATES, []), ctx.state.get(S_CURRENT))


def _info_instruction(ctx: ReadonlyContext) -> str:
    payload = ctx.state.get(S_FACTS) or {}
    return prompts.info_instruction(
        payload.get("facts", {}),
        payload.get("lang", "en"),
        payload.get("intent", "procedure_info"),
        ctx.state.get(S_QUERY, ""),
    )


def build_router_agent(deps: Deps) -> LlmAgent:
    return LlmAgent(
        name="router_agent",
        description="Detects language/variety and intent, and picks a procedure from retrieved candidates.",
        model=_model(deps, MODELS.flash, offline_route),
        instruction=_router_instruction,
        output_schema=for_gemini(RouteDecision),
        output_key=S_ROUTE,
        generate_content_config=_config(deps, 0.0),
        disallow_transfer_to_parent=True,
        disallow_transfer_to_peers=True,
    )


def build_info_agent(deps: Deps) -> LlmAgent:
    return LlmAgent(
        name="info_agent",
        description="Explains one verified procedure in plain language, using only record fields.",
        model=_model(deps, MODELS.flash, offline_info),
        instruction=_info_instruction,
        include_contents="none",  # sees only the record + question, never other turns
        output_schema=for_gemini(InfoAnswer),
        output_key=S_INFO,
        generate_content_config=_config(deps, 0.3),
        disallow_transfer_to_parent=True,
        disallow_transfer_to_peers=True,
    )


def build_checklist_agent(deps: Deps) -> LlmAgent:
    return LlmAgent(
        name="checklist_agent",
        description="Adds short, grounded tips to the verified document checklist.",
        model=_model(deps, MODELS.flash, offline_checklist),
        instruction=_checklist_instruction,
        include_contents="none",
        output_schema=for_gemini(ChecklistTips),
        output_key=S_TIPS,
        generate_content_config=_config(deps, 0.2),
        disallow_transfer_to_parent=True,
        disallow_transfer_to_peers=True,
    )


def build_office_agent(deps: Deps) -> LlmAgent:
    return LlmAgent(
        name="office_agent",
        description="Finds the offices that handle one verified procedure, using the find_offices tool.",
        model=_tool_model(deps, MODELS.flash, offline_office),
        instruction=_office_instruction,
        include_contents="none",
        tools=[FunctionTool(make_find_offices(deps.kb))],
        before_model_callback=office_call_budget,
        output_schema=for_gemini(OfficeChoice),
        output_key=S_OFFICE_CHOICE,
        generate_content_config=_config(deps, 0.0),
        disallow_transfer_to_parent=True,
        disallow_transfer_to_peers=True,
    )


class GovNavRoot(BaseAgent):
    """Root orchestrator: retrieval → router → gates → specialist agents → guards.

    Extension point for ``form_locator_agent`` (owned by the form pipeline): build it
    in ``__init__`` next to the other delegates, add it to ``sub_agents``, and make
    :meth:`_locate_form` an async step (like :meth:`_office_step`) that runs it for
    ``Intent.FORM`` and returns a :class:`FormChip` rebuilt from the KB form map,
    never from model text. Until then the card's ``form`` stays ``None`` and
    ``hasForm`` tells the UI that a form exists.
    """

    model_config: ClassVar[ConfigDict] = ConfigDict(arbitrary_types_allowed=True)

    deps: Deps
    router_agent: LlmAgent
    info_agent: LlmAgent
    checklist_agent: LlmAgent
    office_agent: LlmAgent

    def __init__(self, deps: Deps) -> None:
        router = build_router_agent(deps)
        info = build_info_agent(deps)
        checklist = build_checklist_agent(deps)
        office = build_office_agent(deps)
        super().__init__(  # type: ignore[call-arg]  # pydantic fields declared above
            name="govnav_root",
            description="GovNavAI root agent",
            deps=deps,
            router_agent=router,
            info_agent=info,
            checklist_agent=checklist,
            office_agent=office,
            sub_agents=[router, info, checklist, office],
        )

    # -- helpers -----------------------------------------------------------------
    def _event(self, ctx: InvocationContext, delta: dict[str, Any]) -> Event:
        return Event(
            invocation_id=ctx.invocation_id,
            author=self.name,
            branch=ctx.branch,
            actions=EventActions(state_delta=delta),
        )

    @staticmethod
    def _skipped(agent: str, label: str, why: str) -> dict[str, Any]:
        return TraceStep(agent=agent, label=label, ms=0, detail=f"skipped: {why}").model_dump(by_alias=True)

    @staticmethod
    def _user_text(ctx: InvocationContext) -> str:
        content = ctx.user_content
        if not content or not content.parts:
            return ""
        return "".join(p.text or "" for p in content.parts).strip()

    # -- main flow ---------------------------------------------------------------
    async def _run_async_impl(self, ctx: InvocationContext) -> AsyncGenerator[Event, None]:
        t_start = time.perf_counter()
        trace: list[dict[str, Any]] = []
        query = self._user_text(ctx)
        state = ctx.session.state
        current = state.get(S_CURRENT)
        deps = self.deps
        lang_guess = detect_language(query)

        # 1. Retrieval (deterministic)
        result = deps.retriever.search(query, k=5)
        candidates: list[dict[str, Any]] = [
            {
                "id": h.procedure_id,
                "name": (
                    p.name.get(lang_guess.language)
                    if (p := deps.kb.get_procedure(h.procedure_id))
                    else h.procedure_id
                ),
                "confidence": h.confidence,
                "anchored": h.anchored,
            }
            for h in result.hits
        ]
        if current and all(c["id"] != current for c in candidates) and (cp := deps.kb.get_procedure(current)):
            candidates.append(
                {
                    "id": current,
                    "name": cp.name.get(lang_guess.language),
                    "confidence": 0.0,
                    "anchored": False,
                }
            )
        trace.append(
            TraceStep(
                agent="retriever",
                label="RETRIEVE",
                ms=result.latency_ms,
                detail=f"{result.embedder}; novelty={result.novelty:.2f}; "
                f"top={candidates[0]['id'] if candidates else '-'}"
                f" ({candidates[0]['confidence']:.2f})"
                if candidates
                else result.embedder,
            ).model_dump(by_alias=True)
        )
        # Reset per-turn outputs so a failed step can never reuse last turn's result.
        yield self._event(
            ctx,
            {
                S_QUERY: query,
                S_CANDIDATES: candidates,
                S_ROUTE: None,
                S_INFO: None,
                S_FACTS: None,
                S_CHECKLIST: None,
                S_TIPS: None,
                S_OFFICE_CTX: None,
                S_OFFICE_TOOL: None,
                S_OFFICE_CHOICE: None,
                S_OFFICE_CALLS: None,
            },
        )

        # 2. router_agent (LLM, structured output)
        t0 = time.perf_counter()
        try:
            async for ev in self.router_agent.run_async(ctx):
                yield ev
        except Exception as exc:  # model/schema failure -> deterministic router below
            log.warning("router_agent failed: %s", type(exc).__name__)
        raw_route = ctx.session.state.get(S_ROUTE)
        if not raw_route and deps.mode == "gemini":
            # Gemini unavailable (503, quota, timeout): route with the deterministic router
            # instead of declining everything. The gate and grounding checks below still apply.
            raw_route = offline_route(prompts.router_instruction(candidates, current), query)
            trace.append(
                TraceStep(
                    agent="router_agent",
                    label="FALLBACK",
                    ms=0,
                    detail="Gemini unavailable; rule-based router",
                ).model_dump(by_alias=True)
            )
        try:
            route = RouteDecision.model_validate(raw_route or {})
        except ValidationError as exc:
            log.warning("router output failed validation: %s", redact(str(exc))[:300])
            route = RouteDecision(
                intent=Intent.OUT_OF_SCOPE,
                procedure_id=None,
                language=lang_guess.language,
                input_variety=lang_guess.variety,
                confidence=0.0,
                reason="invalid router output",
            )
        trace.append(
            TraceStep(
                agent="router_agent",
                label="ROUTER",
                ms=int((time.perf_counter() - t0) * 1000),
                detail=(
                    f"{route.intent.value} · {route.procedure_id or '-'} · "
                    f"{route.language.value}/{route.input_variety.value}"
                ),
            ).model_dump(by_alias=True)
        )
        lang = route.language

        # 3. Deterministic gate
        cand_by_id = {c["id"]: c for c in candidates}
        threshold = deps.settings.retrieval_threshold
        chosen = route.procedure_id if route.procedure_id in cand_by_id else None
        # A generic message ("how much does it cost?") names no procedure, so it cannot move
        # the conversation to another one, whatever retrieval scores say.
        if result.generic and current in cand_by_id and chosen not in (None, current):
            trace.append(
                TraceStep(
                    agent="gate", label="FOLLOW-UP", ms=0, detail=f"generic message keeps {current}"
                ).model_dump(by_alias=True)
            )
            chosen = current
        retrieval_conf = float(cand_by_id[chosen]["confidence"]) if chosen else 0.0
        # A short follow-up ("what's the fee?") may keep the procedure in view, but only if
        # the question is made of words our records know: "renew my passport" must not
        # inherit the income certificate just because it came next.
        is_follow_up = (
            chosen is not None and chosen == current and result.novelty < NOVELTY_LIMIT and not result.unknown
        )
        # A message that names the procedure through a distinctive word ("NIC", "residence")
        # and clearly beats the runner-up may pass a little below the threshold; one that
        # only shares common words ("I need a certificate") never does.
        named_clearly = (
            chosen is not None
            and bool(cand_by_id[chosen].get("anchored"))
            and candidates[0]["id"] == chosen
            and result.margin >= NAMED_MARGIN
            and retrieval_conf >= threshold * NAMED_THRESHOLD_FACTOR
        )
        ambiguous = result.generic and chosen != current
        card: AnswerCard | DeclineCard | GreetingCard
        intent = route.intent

        if intent is Intent.GREETING:
            card = GreetingCard(text=GREETING_TEXT.get(lang))
        elif (
            intent is Intent.OUT_OF_SCOPE
            or chosen is None
            or (retrieval_conf < threshold and not is_follow_up and not named_clearly)
            or ambiguous
            or route.confidence < 0.35
        ):
            reason = "out_of_scope" if intent is Intent.OUT_OF_SCOPE else "low_confidence"
            intent = Intent.OUT_OF_SCOPE
            suggestions = [
                Candidate(procedure_id=c["id"], name=c["name"], score=c["confidence"])
                for c in candidates[:3]
                if c["confidence"] >= threshold * 0.6
            ]
            card = DeclineCard(text=DECLINE_TEXT.get(lang), reason=reason, suggestions=suggestions)
            trace.append(
                TraceStep(
                    agent="gate",
                    label="DECLINE",
                    ms=0,
                    detail=(
                        f"{reason}: retrieval={retrieval_conf:.2f} "
                        f"router={route.confidence:.2f} threshold={threshold:.2f}"
                    ),
                ).model_dump(by_alias=True)
            )
        else:
            procedure = deps.kb.get_procedure(chosen)
            assert procedure is not None
            facts = record_facts(procedure, lang)
            yield self._event(
                ctx,
                {S_FACTS: {"facts": facts, "lang": lang.value, "intent": intent.value}, S_CURRENT: chosen},
            )

            # 4. info_agent (LLM, writes only from the record)
            t0 = time.perf_counter()
            try:
                async for ev in self.info_agent.run_async(ctx):
                    yield ev
            except Exception as exc:  # model/schema failure -> verified template below
                log.warning("info_agent failed: %s", type(exc).__name__)
            try:
                info = InfoAnswer.model_validate(ctx.session.state.get(S_INFO) or {})
                text = info.text
            except ValidationError:
                text = ""
            other_names = [p.name.get(lang) for p in deps.kb.procedures() if p.id != procedure.id]
            grounding = check_grounding(text, facts, other_procedure_names=other_names) if text else None
            grounded = bool(grounding and grounding.ok)
            if not grounded:
                log.warning(
                    "grounding guard replaced info_agent text (unsupported=%s)",
                    grounding.unsupported if grounding else "empty",
                )
                text = template_answer(procedure, lang)
            trace.append(
                TraceStep(
                    agent="info_agent",
                    label="INFO AGENT",
                    ms=int((time.perf_counter() - t0) * 1000),
                    detail="grounded" if grounded else "replaced by verified template",
                ).model_dump(by_alias=True)
            )

            # 5. Checklist and offices always come from the record; delegates only when asked.
            checklist = build_checklist(procedure, lang)
            near = near_tuple(state.get(S_NEAR))
            offices = office_chips(deps.kb, procedure, near, lang)
            if intent is Intent.CHECKLIST:
                async for ev in self._checklist_step(ctx, procedure, lang, checklist, trace):
                    yield ev
            elif intent is Intent.OFFICE:
                async for ev in self._office_step(ctx, procedure, lang, near, offices, trace):
                    yield ev
            form = self._locate_form(procedure, lang) if intent is Intent.FORM else None

            src = procedure.primary_source
            card = AnswerCard(
                procedure_id=procedure.id,
                procedure_name=procedure.name.get(lang),
                text=text,
                facts=FactCard(
                    office=office_label(procedure.office_type, lang),
                    fee=procedure.fee.label(lang),
                    time=procedure.processing_time.label(lang),
                    is_free=procedure.fee.is_free,
                ),
                source=SourceChip(
                    title=src.title,
                    url=src.url,
                    verified_at=procedure.verification.verified_at,
                    verified_by=procedure.verification.verified_by,
                    demo_data=procedure.verification.demo_data,
                ),
                document_count=len(procedure.required_documents),
                has_form=bool(procedure.form_ids),
                grounded=grounded,
                checklist=checklist,
                offices=offices,
                form=form,
            )

        meta = {
            "language": lang.value,
            "inputVariety": route.input_variety.value if route.input_variety else InputVariety.EN.value,
            "intent": intent.value,
            "latencyMs": int((time.perf_counter() - t_start) * 1000),
            "topCandidate": candidates[0] if candidates else None,
            "routerConfidence": route.confidence,
            "purpose": route.purpose,
        }
        yield self._event(
            ctx,
            {
                # Distances would reveal where the citizen is: the service adds them
                # back to this turn's response only (see delegates.with_distances).
                S_CARD: without_distances(card.model_dump(by_alias=True, mode="json")),
                S_TRACE: trace,
                S_META: meta,
                S_NEAR: None,  # the location is for this turn only
            },
        )
        log.info(
            "ask lang=%s variety=%s intent=%s procedure=%s conf=%.2f latency=%dms",
            meta["language"],
            meta["inputVariety"],
            meta["intent"],
            getattr(card, "procedure_id", None),
            route.confidence,
            meta["latencyMs"],
        )

    # -- delegates ---------------------------------------------------------------
    async def _checklist_step(
        self,
        ctx: InvocationContext,
        procedure: Procedure,
        lang: Lang,
        checklist: list[ChecklistItem],
        trace: list[dict[str, Any]],
    ) -> AsyncGenerator[Event, None]:
        """checklist_agent adds tips; each must pass the tip guard or it is dropped."""
        if not checklist:  # nothing to add tips to: no model call
            trace.append(self._skipped("checklist_agent", "CHECKLIST AGENT", "no documents in the record"))
            return
        t0 = time.perf_counter()
        yield self._event(ctx, {S_CHECKLIST: checklist_payload(procedure, lang)})
        failed = False
        try:
            async for ev in self.checklist_agent.run_async(ctx):
                yield ev
        except Exception as exc:  # model/schema failure -> items stay, tips omitted
            log.warning("checklist_agent failed: %s", type(exc).__name__)
            failed = True
        try:
            tips = ChecklistTips.model_validate(ctx.session.state.get(S_TIPS) or {})
        except ValidationError:
            tips, failed = ChecklistTips(), True
        vocab = tip_vocabulary(procedure, lang, self.deps.kb)
        by_id = {item.id: item for item in checklist}
        accepted: set[str] = set()
        rejected = 0
        for t in tips.tips:
            text = " ".join(t.tip.split())
            if t.document_id not in by_id or t.document_id in accepted or not text:
                rejected += 1
                continue
            if not check_tip(text, vocab, lang).ok:
                rejected += 1
                continue
            by_id[t.document_id] = by_id[t.document_id].model_copy(update={"tip": text})
            accepted.add(t.document_id)
        if rejected:
            # Counts only: a rejected tip may echo text that should not reach the logs.
            log.warning("tip guard dropped %d checklist tip(s)", rejected)
        checklist[:] = [by_id[item.id] for item in checklist]
        if failed and not accepted:
            detail = "failed; checklist shown without tips"
        else:
            detail = f"{len(accepted)} grounded tip(s)"
            if rejected:
                detail += f", {rejected} dropped by the tip guard"
        trace.append(
            TraceStep(
                agent="checklist_agent",
                label="CHECKLIST AGENT",
                ms=int((time.perf_counter() - t0) * 1000),
                detail=detail,
            ).model_dump(by_alias=True)
        )

    async def _office_step(
        self,
        ctx: InvocationContext,
        procedure: Procedure,
        lang: Lang,
        near: tuple[float, float] | None,
        offices: list[OfficeChip],
        trace: list[dict[str, Any]],
    ) -> AsyncGenerator[Event, None]:
        """office_agent picks offices via find_offices; only ids the tool returned survive."""
        if not offices:  # no verified office handles it: no model call
            trace.append(self._skipped("office_agent", "OFFICE AGENT", "no office record handles this"))
            return
        t0 = time.perf_counter()
        yield self._event(
            ctx,
            {
                S_OFFICE_CTX: {
                    "procedure_id": procedure.id,
                    "procedure": procedure.name.get(lang),
                    "lang": lang.value,
                    "location_shared": near is not None,
                },
                S_OFFICE_TOOL: None,
                S_OFFICE_CHOICE: None,
                S_OFFICE_CALLS: 0,
            },
        )
        try:
            async for ev in self.office_agent.run_async(ctx):
                yield ev
        except Exception as exc:  # model/tool failure -> verified ranking stays
            log.warning("office_agent failed: %s", type(exc).__name__)
        try:
            choice = OfficeChoice.model_validate(ctx.session.state.get(S_OFFICE_CHOICE) or {})
        except ValidationError:
            choice = OfficeChoice()
        allowed = set(ctx.session.state.get(S_OFFICE_TOOL) or [])
        chosen = chips_for_ids(self.deps.kb, procedure, choice.office_ids, allowed, near, lang)
        dropped = len(set(choice.office_ids)) - len(chosen)
        if chosen:
            offices[:] = chosen
            detail = f"{len(chosen)} of {len(allowed)} from find_offices"
            if dropped:
                detail += f", {dropped} not from the tool dropped"
            if choice.reason:
                detail += f" · {redact(choice.reason)[:120]}"
        else:
            detail = "no valid choice; showing the verified ranking"
        trace.append(
            TraceStep(
                agent="office_agent",
                label="OFFICE AGENT",
                ms=int((time.perf_counter() - t0) * 1000),
                detail=detail,
            ).model_dump(by_alias=True)
        )

    def _locate_form(self, procedure: Procedure, lang: Lang) -> FormChip | None:
        """Extension point for form_locator_agent (see the class docstring). Not built here."""
        return None
