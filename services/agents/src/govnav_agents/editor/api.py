"""HTTP routes for the Procedure editor (officer console, BUILD_PROMPT item 9).

Every route needs a signed-in officer (:data:`OfficerDep`). Nothing a drafter writes is
live until a named officer approves it here.
"""

from __future__ import annotations

import logging
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from govnav_agents import paths
from govnav_agents.agents.deps import Deps
from govnav_agents.api.officer import OfficerDep
from govnav_agents.api.security import RateLimiter
from govnav_agents.editor.gemini import DraftingUnavailableError, gemini_drafter
from govnav_agents.editor.service import (
    ApprovalInvalidError,
    DraftClosedError,
    DraftConflictError,
    DraftDecision,
    DraftNotFoundError,
    DraftTooLargeError,
    DraftUpdate,
    EditorService,
    OfflineNeedsTextError,
)
from govnav_agents.editor.source import (
    MAX_SOURCE_BYTES,
    SourceTooLargeError,
    UnsupportedSourceError,
    load_source,
)
from govnav_agents.kb.repository import KnowledgeBaseError
from govnav_agents.llm.models import MODELS
from govnav_agents.schemas import OfficerProfile, ProcedureApprovalRequest, ProcedureDraft

log = logging.getLogger(__name__)
router = APIRouter()

SLUG = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"
PREFIX = "/v1/officer/procedures"


def setup(state: Any, deps: Deps) -> None:
    """Called once at start-up to attach this feature's services to ``app.state``."""
    drafter = (
        gemini_drafter(deps.settings.gemini_api_key, MODELS.pro)
        if deps.mode == "gemini" and deps.settings.gemini_api_key
        else None
    )
    state.editor = EditorService(deps, paths.RUNTIME_DIR, drafter)
    state.editor_limiter = RateLimiter(rate_per_min=6, burst=3)


def _service(request: Request) -> EditorService:
    service: EditorService = request.app.state.editor
    return service


ServiceDep = Annotated[EditorService, Depends(_service)]


def _officer_key(officer: OfficerProfile) -> str:
    return f"editor:{officer.email or officer.name}"


def _draft_summary(d: ProcedureDraft) -> dict[str, Any]:
    name = d.record.get("name")
    return {
        "id": d.id,
        "procedureId": d.procedure_id,
        "baseVersion": d.base_version,
        "name": name if isinstance(name, dict) else None,
        "status": d.status.value,
        "model": d.model,
        "createdAt": d.created_at.isoformat(),
        "createdBy": d.created_by,
        "decidedAt": d.decided_at.isoformat() if d.decided_at else None,
        "decidedBy": d.decided_by,
        "sourceTitle": d.source.title,
        "citations": len(d.citations),
        "warnings": len(d.warnings),
    }


def _not_found() -> HTTPException:
    return HTTPException(status_code=404, detail="draft not found")


def _closed() -> HTTPException:
    return HTTPException(status_code=409, detail="draft_closed")


@router.get(PREFIX)
async def list_procedures(_: OfficerDep, service: ServiceDep) -> dict[str, Any]:
    """Live procedures (with their verification stamp) and every draft, newest first."""
    procs = sorted(service.deps.kb.procedures(), key=lambda p: (p.category.value, p.id))
    items = [
        {
            "id": p.id,
            "name": p.name.model_dump(),
            "version": p.version,
            "category": p.category.value,
            "verification": p.verification.model_dump(by_alias=True, mode="json"),
        }
        for p in procs
    ]
    return {"items": items, "drafts": [_draft_summary(d) for d in service.all_drafts()]}


@router.post(f"{PREFIX}/drafts", response_model=ProcedureDraft, response_model_by_alias=True)
async def create_draft(
    request: Request,
    officer: OfficerDep,
    service: ServiceDep,
    file: Annotated[UploadFile, File(description="Circular: PDF, PNG, JPEG or UTF-8 .txt, up to 15 MB")],
    procedure_id: Annotated[str, Form(alias="procedureId", pattern=SLUG, min_length=2, max_length=64)],
    source_title: Annotated[str, Form(alias="sourceTitle", min_length=3, max_length=200)],
    source_url: Annotated[
        str | None, Form(alias="sourceUrl", max_length=500, pattern=r"^https?://\S+$")
    ] = None,
    publisher: Annotated[str | None, Form(max_length=160)] = None,
) -> ProcedureDraft:
    """Draft a procedure record from an uploaded circular (Gemini Pro, or the offline reader)."""
    if not request.app.state.editor_limiter.allow(_officer_key(officer)):
        raise HTTPException(status_code=429, detail="too many drafts, please wait a moment")
    data = await file.read(MAX_SOURCE_BYTES + 1)
    filename, content_type = file.filename, file.content_type
    await file.close()
    try:
        source = load_source(data, filename, content_type)
    except SourceTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from None
    except UnsupportedSourceError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from None
    finally:
        del data
    try:
        return await service.create_draft(
            source=source,
            procedure_id=procedure_id,
            source_title=source_title,
            source_url=source_url or None,
            publisher=publisher,
            officer=officer,
        )
    except OfflineNeedsTextError:
        raise HTTPException(status_code=503, detail="offline_needs_text") from None
    except DraftingUnavailableError:
        raise HTTPException(status_code=503, detail="drafting_unavailable") from None


@router.get(f"{PREFIX}/drafts/{{draft_id}}", response_model=ProcedureDraft, response_model_by_alias=True)
async def get_draft(draft_id: str, _: OfficerDep, service: ServiceDep) -> ProcedureDraft:
    try:
        return service.get(draft_id)
    except DraftNotFoundError:
        raise _not_found() from None


@router.put(f"{PREFIX}/drafts/{{draft_id}}", response_model=ProcedureDraft, response_model_by_alias=True)
async def save_draft(draft_id: str, body: DraftUpdate, _: OfficerDep, service: ServiceDep) -> ProcedureDraft:
    """Save the officer's edits. Citations are re-checked against the stored source text."""
    try:
        return service.save(draft_id, body)
    except DraftNotFoundError:
        raise _not_found() from None
    except DraftClosedError:
        raise _closed() from None
    except DraftTooLargeError:
        raise HTTPException(status_code=413, detail="record too large") from None


@router.get(f"{PREFIX}/drafts/{{draft_id}}/source")
async def draft_source(draft_id: str, _: OfficerDep, service: ServiceDep) -> FileResponse:
    """The uploaded circular, exactly as stored (never cached)."""
    try:
        path, mime = service.source_file(draft_id)
    except DraftNotFoundError:
        raise HTTPException(status_code=404, detail="source not found") from None
    return FileResponse(
        path, media_type=mime, headers={"Cache-Control": "no-store", "Content-Disposition": "inline"}
    )


@router.post(
    f"{PREFIX}/drafts/{{draft_id}}/reject", response_model=ProcedureDraft, response_model_by_alias=True
)
async def reject_draft(
    draft_id: str, body: DraftDecision, officer: OfficerDep, service: ServiceDep
) -> ProcedureDraft:
    try:
        return service.reject(draft_id, body, officer)
    except DraftNotFoundError:
        raise _not_found() from None
    except DraftClosedError:
        raise _closed() from None


@router.post(f"{PREFIX}/drafts/{{draft_id}}/approve")
async def approve_draft(
    draft_id: str, body: ProcedureApprovalRequest, officer: OfficerDep, service: ServiceDep
) -> dict[str, Any]:
    """Publish the officer's final record. The server stamps verifiedBy/verifiedAt."""
    if service.deps.settings.kb_backend != "local":
        raise HTTPException(status_code=501, detail="publishing to Firestore lands with the deploy milestone")
    try:
        proc = await run_in_threadpool(service.approve, draft_id, body, officer)
    except DraftNotFoundError:
        raise _not_found() from None
    except DraftClosedError:
        raise _closed() from None
    except DraftConflictError:
        raise HTTPException(status_code=409, detail="live_record_changed") from None
    except DraftTooLargeError:
        raise HTTPException(status_code=413, detail="record too large") from None
    except ApprovalInvalidError as exc:
        raise HTTPException(status_code=422, detail=exc.errors) from None
    except KnowledgeBaseError:
        raise HTTPException(status_code=422, detail="the record could not be published") from None
    return {"ok": True, "procedure": proc.model_dump(by_alias=True, mode="json", exclude_none=True)}


@router.get(f"{PREFIX}/{{procedure_id}}")
async def get_live_procedure(procedure_id: str, _: OfficerDep, service: ServiceDep) -> dict[str, Any]:
    """The full live record, for the editor's "changed" badges."""
    proc = service.deps.kb.get_procedure(procedure_id)
    if proc is None:
        raise HTTPException(status_code=404, detail="procedure not found")
    return proc.model_dump(by_alias=True, mode="json", exclude_none=True)
