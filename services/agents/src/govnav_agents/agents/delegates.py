"""Deterministic parts of checklist_agent and office_agent.

"Gemini decides, deterministic code guarantees correctness": the checklist items
and the office chips on every answer card are copied from KB records here. The
LLM delegates may only add grounded tips (checklist_agent) or pick a subset of
the offices that :func:`find_offices` returned (office_agent); the root agent
enforces both.
"""

from __future__ import annotations

import json
import statistics
from collections.abc import Callable
from typing import Any

from google.adk.agents.callback_context import CallbackContext
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.tools.tool_context import ToolContext
from google.genai import types

from govnav_agents.kb.repository import LocalKnowledgeBase, haversine_km
from govnav_agents.schemas import (
    ChecklistItem,
    GeoPoint,
    Lang,
    Office,
    OfficeChip,
    Procedure,
)

# Session-state keys used by the delegates ("turn:*" keys are reset every turn).
S_NEAR = "temp:turn:near"
"""The citizen's approximate location, for this turn only. ADK keeps ``temp:`` state in
memory for one invocation and strips it from every stored event, so it never lands
in session history. It is also never logged and never put in a prompt."""
S_CHECKLIST = "turn:checklist"
S_TIPS = "turn:tips"
S_OFFICE_CTX = "turn:office_ctx"
S_OFFICE_TOOL = "temp:turn:office_tool"
"""Office ids that find_offices actually returned this turn (the allowed set). With a
shared location they are the nearest offices, so this is ``temp:`` state too: never
stored in session history."""
S_OFFICE_CHOICE = "turn:office_choice"
S_OFFICE_CALLS = "turn:office_calls"

MAX_OFFICES = 3
TOOL_LIMIT = 8
OFFICE_MAX_MODEL_CALLS = 4
"""find_offices, maybe one retry, the final answer, and one spare. A model that keeps
calling tools (or keeps sending an answer that fails the schema) is stopped here
instead of running until ADK's per-invocation limit."""


def build_checklist(p: Procedure, lang: Lang) -> list[ChecklistItem]:
    """Every required document of the record, in the answer language."""
    return [
        ChecklistItem(
            id=d.id,
            name=d.name.get(lang),
            note=d.note.get(lang) if d.note else None,
            conditional=d.conditional.get(lang) if d.conditional else None,
            ai_can_prefill=d.ai_can_prefill,
        )
        for d in p.required_documents
    ]


def checklist_payload(p: Procedure, lang: Lang) -> dict[str, Any]:
    """What checklist_agent may write tips from: documents, notes, conditions, office flow."""
    return {
        "lang": lang.value,
        "procedure": p.name.get(lang),
        "office_flow": p.office_flow.get(lang),
        "steps": [s.get(lang) for s in p.steps],
        "documents": [
            {
                "id": d.id,
                "name": d.name.get(lang),
                "note": d.note.get(lang) if d.note else None,
                "conditional": d.conditional.get(lang) if d.conditional else None,
            }
            for d in p.required_documents
        ],
    }


def near_tuple(raw: Any) -> tuple[float, float] | None:
    """Validate a ``turn:near`` value (or tool arguments) into (lat, lng), else None."""
    if not isinstance(raw, dict):
        return None
    try:
        point = GeoPoint.model_validate(raw)
    except ValueError:
        return None
    return (point.lat, point.lng)


def rank_offices(
    kb: LocalKnowledgeBase,
    procedure: Procedure,
    near: tuple[float, float] | None,
    *,
    limit: int = MAX_OFFICES,
) -> list[tuple[Office, float | None]]:
    """Offices that handle ``procedure``, best first.

    * With ``near``: nearest first, but if none of the nearest ``limit`` offices is
      the procedure's own office type, the last slot goes to the nearest one that is.
    * Without ``near``: the procedure's own office type first. Ties go to offices
      close to the middle of the handling offices, so a far-away head office comes
      after the local ones.
    """
    rows = kb.offices_for(procedure.id, near=near)
    if not rows:
        return []

    def matches(o: Office) -> bool:
        return o.type is procedure.office_type

    if near is not None:
        rows.sort(key=lambda r: (r[1] if r[1] is not None else float("inf"), not matches(r[0]), r[0].id))
        top = rows[:limit]
        if not any(matches(o) for o, _ in top):
            best = next((r for r in rows[limit:] if matches(r[0])), None)
            if best is not None:
                top = [*top[: limit - 1], best]
        return top

    mid_lat = statistics.median(o.location.lat for o, _ in rows)
    mid_lng = statistics.median(o.location.lng for o, _ in rows)
    rows.sort(
        key=lambda r: (
            not matches(r[0]),
            haversine_km(mid_lat, mid_lng, r[0].location.lat, r[0].location.lng),
            r[0].id,
        )
    )
    return rows[:limit]


def office_chip(o: Office, km: float | None, lang: Lang) -> OfficeChip:
    return OfficeChip(
        id=o.id,
        name=o.name.get(lang),
        type=o.type,
        address=o.address.get(lang),
        phone=o.phone,
        location=o.location,
        hours=list(o.hours),
        distance_km=round(km, 1) if km is not None else None,
        queue_status=o.queue_status,
    )


def without_distances(card: dict[str, Any]) -> dict[str, Any]:
    """The card as kept in session state: office distances and distance order removed.

    Distances to three known offices would place the citizen within a few hundred
    metres, so they never enter session state or history, and a distance-ranked card
    is stored in id order instead. :func:`with_distances` puts the distances and the
    nearest-first order back on this turn's response only. (Which offices are listed
    still hints at the area; see the D-024 note on in-memory sessions.)
    """
    offices = card.get("offices")
    if not offices:
        return card
    ranked_by_distance = any(o.get("distanceKm") is not None for o in offices)
    stripped = [{**o, "distanceKm": None} for o in offices]
    if ranked_by_distance:
        stripped.sort(key=lambda o: str(o.get("id", "")))
    return {**card, "offices": stripped}


def with_distances(card: dict[str, Any], near: GeoPoint | None) -> dict[str, Any]:
    """Add each office chip's distance from ``near`` (the request's own location),
    nearest first."""
    offices = card.get("offices")
    if near is None or not offices:
        return card
    out = []
    for o in offices:
        loc = o.get("location") or {}
        try:
            km = haversine_km(near.lat, near.lng, float(loc["lat"]), float(loc["lng"]))
        except (KeyError, TypeError, ValueError):
            out.append(o)
            continue
        out.append({**o, "distanceKm": round(km, 1)})
    # Nearest first (stable; any chip without a location goes last).
    out.sort(key=lambda o: o["distanceKm"] if o.get("distanceKm") is not None else float("inf"))
    return {**card, "offices": out}


def office_chips(
    kb: LocalKnowledgeBase, procedure: Procedure, near: tuple[float, float] | None, lang: Lang
) -> list[OfficeChip]:
    return [office_chip(o, km, lang) for o, km in rank_offices(kb, procedure, near)]


def chips_for_ids(
    kb: LocalKnowledgeBase,
    procedure: Procedure,
    ids: list[str],
    allowed: set[str],
    near: tuple[float, float] | None,
    lang: Lang,
) -> list[OfficeChip]:
    """Office chips for office_agent's choice, keeping only ids the tool returned.

    Every chip is rebuilt from the KB record (never from model text), and an id
    must also still handle the procedure.
    """
    out: list[OfficeChip] = []
    seen: set[str] = set()
    for oid in ids:
        if oid in seen or oid not in allowed:
            continue
        office = kb.get_office(oid)
        if office is None or procedure.id not in office.handles:
            continue
        km = haversine_km(near[0], near[1], office.location.lat, office.location.lng) if near else None
        out.append(office_chip(office, km, lang))
        seen.add(oid)
        if len(out) == MAX_OFFICES:
            break
    return out


def make_find_offices(kb: LocalKnowledgeBase) -> Callable[..., dict[str, Any]]:
    """Build office_agent's ``find_offices`` tool, bound to the knowledge base."""

    def find_offices(
        procedure_id: str,
        lat: float | None = None,
        lng: float | None = None,
        tool_context: ToolContext | None = None,
    ) -> dict[str, Any]:
        """List verified offices that handle a procedure, best match first.

        Args:
            procedure_id: The procedure id given in your instructions.
            lat: Leave empty. If the citizen shared their location, the app uses it.
            lng: Leave empty. If the citizen shared their location, the app uses it.

        Returns:
            The offices (id, name, type, whether it is the procedure's own office
            type, queue status) in rank order. Distances are not shown to you.
        """

        def state_get(key: str) -> Any:
            return tool_context.state.get(key) if tool_context is not None else None

        ctx = state_get(S_OFFICE_CTX) or {}
        expected = ctx.get("procedure_id")
        if expected and procedure_id != expected:
            return {"error": f"unknown procedure_id; use {expected!r}", "offices": []}
        procedure = kb.get_procedure(procedure_id)
        if procedure is None:
            return {"error": "unknown procedure_id", "offices": []}
        lang = Lang(ctx.get("lang", "en"))
        # The citizen's own (opt-in) location wins; model-supplied coordinates are
        # used only when that is absent and they are inside Sri Lanka.
        near = near_tuple(state_get(S_NEAR))
        if near is None and lat is not None and lng is not None:
            near = near_tuple({"lat": lat, "lng": lng})
        rows = rank_offices(kb, procedure, near, limit=TOOL_LIMIT)
        ids = [o.id for o, _ in rows]
        if tool_context is not None:
            previous = list(state_get(S_OFFICE_TOOL) or [])
            tool_context.state[S_OFFICE_TOOL] = previous + [i for i in ids if i not in previous]
        return {
            "procedure_id": procedure.id,
            "procedure_office_type": procedure.office_type.value,
            "sorted_by": "distance" if near else "office_type",
            "offices": [
                {
                    "id": o.id,
                    "name": o.name.get(lang),
                    "type": o.type.value,
                    "is_procedure_office_type": o.type is procedure.office_type,
                    "queue": o.queue_status.value,
                    "rank": i + 1,
                }
                for i, (o, _) in enumerate(rows)
            ],
        }

    return find_offices


def office_call_budget(callback_context: CallbackContext, llm_request: LlmRequest) -> LlmResponse | None:
    """before_model_callback for office_agent: cap its model calls for this turn.

    Past the budget the model is not called; an empty choice ends the tool loop and
    the root agent keeps the verified ranking.
    """
    calls = int(callback_context.state.get(S_OFFICE_CALLS) or 0) + 1
    callback_context.state[S_OFFICE_CALLS] = calls
    if calls <= OFFICE_MAX_MODEL_CALLS:
        return None
    empty = {"officeIds": [], "reason": "model-call budget reached"}
    return LlmResponse(
        content=types.Content(role="model", parts=[types.Part(text=json.dumps(empty))]),
        turn_complete=True,
    )
