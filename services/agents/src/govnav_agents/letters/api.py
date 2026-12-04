"""HTTP routes for request letters. Letters are written and printed in memory, never stored.

- ``POST /v1/letters/draft`` the citizen's purpose and profile -> a reviewable letter
- ``POST /v1/letters/pdf``   the citizen-confirmed (possibly edited) letter -> A4 PDF
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from govnav_agents.agents.deps import Deps
from govnav_agents.api.security import RateLimiter, client_key
from govnav_agents.letters.pdf import render_letter_pdf
from govnav_agents.letters.writer import UnknownProcedureError, gemini_letter_writer, write_letter
from govnav_agents.llm.models import MODELS
from govnav_agents.schemas import Letter, LetterRequest

log = logging.getLogger(__name__)
router = APIRouter()


def setup(state: Any, deps: Deps) -> None:
    state.letter_writer = (
        gemini_letter_writer(deps.gemini, MODELS.flash)
        if deps.mode == "gemini" and deps.gemini.available
        else None
    )
    state.letter_limiter = RateLimiter(rate_per_min=10, burst=4)


@router.post("/v1/letters/draft", response_model=Letter, response_model_by_alias=True)
async def draft_letter(body: LetterRequest, request: Request) -> Letter:
    state = request.app.state
    if not state.letter_limiter.allow(client_key(request)):
        raise HTTPException(status_code=429, detail="too many letters, please wait a moment")
    writer = state.letter_writer
    shield = getattr(state, "shield", None)
    if writer is not None and shield is not None:
        # Model Armor (D-036): flagged text never reaches Gemini; the template letter is used.
        screened = await shield.check(f"{body.purpose}\n{body.details or ''}")
        if screened.flagged:
            log.info("letter request flagged by Model Armor (%s); template letter", screened.detail)
            writer = None
    try:
        return await write_letter(body, state.deps.kb, writer)
    except UnknownProcedureError:
        raise HTTPException(status_code=404, detail="procedure not found") from None


@router.post("/v1/letters/pdf")
async def letter_pdf(body: Letter) -> Response:
    try:
        pdf = render_letter_pdf(body)
    except ValueError:
        raise HTTPException(status_code=422, detail="letter_too_long") from None
    return Response(
        pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{body.procedure_id}-request-letter.pdf"',
            "Cache-Control": "no-store",
        },
    )
