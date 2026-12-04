"""HTTP routes for the insights feature.

* ``POST /v1/feedback/visit`` (public, rate-limited): a citizen's anonymous first-visit outcome.
* ``POST /v1/officer/feedback/visit`` (officer): the same, reported at the counter.
* ``GET /v1/officer/insights?days=7|30|90`` (officer): the dashboard summary.

The ``/v1/ask`` handler calls :func:`record_ask` once per turn. Recording never
breaks an answer: any failure is logged by exception type only.
"""

from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request

from govnav_agents import paths
from govnav_agents.agents.deps import Deps
from govnav_agents.api.officer import OfficerDep
from govnav_agents.api.security import RateLimiter, client_key
from govnav_agents.insights.store import WINDOWS, InsightsStore, Reporter
from govnav_agents.runtime import FirestoreEventLog, firestore_client, uses_firestore
from govnav_agents.schemas import AskRequest, AskResponse, InsightsSummary, VisitFeedback

log = logging.getLogger(__name__)
router = APIRouter()


def setup(state: Any, deps: Deps) -> None:
    """Called once at start-up to attach this feature's services to ``app.state``."""
    log_ = (
        FirestoreEventLog(firestore_client(deps.settings.google_cloud_project), "runtime_insights_events")
        if uses_firestore(deps.settings)
        else None
    )
    state.insights = InsightsStore(paths.RUNTIME_DIR / "insights", log=log_)
    state.feedback_limiter = RateLimiter(rate_per_min=10, burst=5)
    # A coarse cap across all citizens: client_key() trusts X-Forwarded-For, so a
    # per-client limit alone can be dodged by changing that header on every request.
    state.feedback_global_limiter = RateLimiter(rate_per_min=120, burst=60)


def record_ask(state: Any, req: AskRequest, resp: AskResponse) -> None:
    """Hook for /v1/ask. Never raises."""
    try:
        store: InsightsStore = state.insights
        store.record_ask(req, resp)
    except Exception as exc:  # recording must never break an answer
        log.warning("insights: could not record ask event (%s)", type(exc).__name__)


def _store(request: Request) -> InsightsStore:
    store: InsightsStore = request.app.state.insights
    return store


def _unprocessable(loc: str, msg: str) -> HTTPException:
    return HTTPException(status_code=422, detail=[{"loc": ["body", loc], "msg": msg}])


def _accept(request: Request, body: VisitFeedback, reporter: Reporter) -> dict[str, bool]:
    kb = request.app.state.deps.kb
    if kb.get_procedure(body.procedure_id) is None:
        raise _unprocessable("procedureId", "unknown procedure")
    if body.office_id is not None and kb.get_office(body.office_id) is None:
        raise _unprocessable("officeId", "unknown office")
    _store(request).record_visit(body, reporter)
    return {"ok": True}


@router.post("/v1/feedback/visit")
async def citizen_visit_feedback(body: VisitFeedback, request: Request) -> dict[str, bool]:
    """Anonymous: no request, session or device ids are accepted (the model forbids extra keys)."""
    limiter: RateLimiter = request.app.state.feedback_limiter
    overall: RateLimiter = request.app.state.feedback_global_limiter
    if not limiter.allow(client_key(request)) or not overall.allow("all"):
        raise HTTPException(status_code=429, detail="too many requests, please wait a moment")
    return _accept(request, body, "citizen")


@router.post("/v1/officer/feedback/visit")
async def officer_visit_feedback(
    body: VisitFeedback, request: Request, officer: OfficerDep
) -> dict[str, bool]:
    return _accept(request, body, "officer")


@router.get("/v1/officer/insights", response_model=InsightsSummary, response_model_by_alias=True)
async def insights_summary(
    request: Request,
    officer: OfficerDep,
    days: Annotated[int, Query(description="Window length: 7, 30 or 90 days")] = 30,
) -> InsightsSummary:
    if days not in WINDOWS:
        raise HTTPException(
            status_code=422, detail=[{"loc": ["query", "days"], "msg": "must be 7, 30 or 90"}]
        )
    return _store(request).summary(days)
