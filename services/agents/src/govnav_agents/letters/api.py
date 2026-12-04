"""HTTP routes for request letters. Letters are written and printed in memory, never stored.

- ``POST /v1/letters/draft`` the citizen's purpose and profile -> a reviewable letter
- ``POST /v1/letters/pdf``   the citizen-confirmed (possibly edited) letter -> A4 PDF
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from govnav_agents.agents.deps import Deps
from govnav_agents.api.security import RateLimiter, client_key
from govnav_agents.letters.pdf import render_letter_pdf
from govnav_agents.letters.writer import UnknownProcedureError, gemini_letter_writer, write_letter
from govnav_agents.llm.models import MODELS
from govnav_agents.schemas import Letter, LetterRequest

router = APIRouter()


def setup(state: Any, deps: Deps) -> None:
    state.letter_writer = (
        gemini_letter_writer(deps.settings.gemini_api_key, MODELS.flash)
        if deps.mode == "gemini" and deps.settings.gemini_api_key
        else None
    )
    state.letter_limiter = RateLimiter(rate_per_min=10, burst=4)


@router.post("/v1/letters/draft", response_model=Letter, response_model_by_alias=True)
async def draft_letter(body: LetterRequest, request: Request) -> Letter:
    state = request.app.state
    if not state.letter_limiter.allow(client_key(request)):
        raise HTTPException(status_code=429, detail="too many letters, please wait a moment")
    try:
        return await write_letter(body, state.deps.kb, state.letter_writer)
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
