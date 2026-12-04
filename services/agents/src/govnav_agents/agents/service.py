"""Runs the ADK agent tree for one citizen turn and maps it to the API response."""

from __future__ import annotations

import logging
import uuid
from typing import Any

from google.adk.agents.run_config import RunConfig
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types

from govnav_agents.agents.delegates import S_NEAR, with_distances
from govnav_agents.agents.deps import Deps
from govnav_agents.agents.labels import UNSAFE_TEXT
from govnav_agents.agents.root import S_CARD, S_CURRENT, S_META, S_TRACE, GovNavRoot
from govnav_agents.safety import PromptShield
from govnav_agents.schemas import AskRequest, AskResponse, DeclineCard, Intent, TraceStep
from govnav_agents.sl.language import detect_language

log = logging.getLogger(__name__)
APP_NAME = "agents"  # ADK infers the app name from the agent package directory
USER_ID = "citizen"  # citizens are anonymous; sessions are in-memory and expire with the process
# A turn needs at most ~6 model calls (router, info, one delegate with a tool loop).
# This backstop stops a misbehaving model long before ADK's default of 500.
RUN_CONFIG = RunConfig(max_llm_calls=12)


class AskService:
    def __init__(self, deps: Deps, shield: PromptShield | None = None) -> None:
        self.deps = deps
        self.shield = shield  # Model Armor, screening the message before any agent runs (D-036)
        self.root = GovNavRoot(deps)
        self.sessions = InMemorySessionService()
        self.runner = Runner(app_name=APP_NAME, agent=self.root, session_service=self.sessions)

    async def _session_id(self, requested: str | None, procedure_context: str | None) -> str:
        if requested:
            existing = await self.sessions.get_session(
                app_name=APP_NAME, user_id=USER_ID, session_id=requested
            )
            if existing is not None:
                return requested
        session = await self.sessions.create_session(
            app_name=APP_NAME,
            user_id=USER_ID,
            session_id=requested or uuid.uuid4().hex,
            state={S_CURRENT: procedure_context} if procedure_context else {},
        )
        return session.id

    async def ask(self, req: AskRequest) -> AskResponse:
        session_id = await self._session_id(req.session_id, req.procedure_context)
        shield_trace: list[dict[str, Any]] = []
        if self.shield is not None:
            screened = await self.shield.check(req.message)
            shield_trace.append(
                TraceStep(
                    agent="model_armor", label="SHIELD", ms=screened.ms, detail=screened.detail
                ).model_dump(by_alias=True)
            )
            if screened.flagged:
                guess = detect_language(req.message)
                card = DeclineCard(text=UNSAFE_TEXT.get(guess.language), reason="unsafe")
                return AskResponse.model_validate(
                    {
                        "sessionId": session_id,
                        "language": guess.language,
                        "inputVariety": guess.variety,
                        "intent": Intent.OUT_OF_SCOPE,
                        "card": card.model_dump(by_alias=True),
                        "trace": shield_trace,
                        "mode": self.deps.mode,
                        "latencyMs": screened.ms,
                    }
                )
        # The location is temp: state: in memory for this invocation only, stripped from
        # every stored event, and always set (to None when absent) so no turn inherits it.
        delta: dict[str, Any] = {S_NEAR: req.near.model_dump() if req.near else None}
        if req.procedure_context:
            delta[S_CURRENT] = req.procedure_context
        final: dict[str, Any] = {}
        async for event in self.runner.run_async(
            user_id=USER_ID,
            session_id=session_id,
            new_message=types.Content(role="user", parts=[types.Part(text=req.message)]),
            state_delta=delta,
            run_config=RUN_CONFIG,
        ):
            sd = event.actions.state_delta if event.actions else None
            if sd and S_CARD in sd:
                final = dict(sd)
        if not final:
            raise RuntimeError("agent run produced no card")
        meta = final[S_META]
        return AskResponse.model_validate(
            {
                "sessionId": session_id,
                "language": meta["language"],
                "inputVariety": meta["inputVariety"],
                "intent": meta["intent"],
                "card": with_distances(final[S_CARD], req.near),
                "trace": shield_trace + final[S_TRACE],
                "mode": self.deps.mode,
                "latencyMs": meta["latencyMs"],
            }
        )
