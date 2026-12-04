"""Procedure editor service: draft from a circular, officer edits, named approval.

Lifecycle::

    upload circular → drafter (Gemini Pro | offline heuristic) → quote check → draft
      · the file is kept as draft-sources/<sha256>.<ext>, plus its page text for re-checks
      · PUT: officer edits (citations re-checked against the stored text)
      · reject: status rejected
      · approve: data/procedures/<id>.json, retrieval rebuilt, status approved

Nothing reaches citizens until a signed-in officer approves. The server, not the
browser, stamps ``verifiedBy`` / ``verifiedAt``, and an access-code session can only
ever publish ``demoData: true`` records.
"""

from __future__ import annotations

import copy
import datetime as dt
import hashlib
import json
import logging
import re
import secrets
import threading
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field, ValidationError

from govnav_agents.agents.deps import Deps
from govnav_agents.editor.citations import CitationCheck, SourceText, covers, uncovered, verify
from govnav_agents.editor.drafting import build_record
from govnav_agents.editor.extraction import CITABLE_FIELD, ProcedureExtraction
from govnav_agents.editor.gemini import Drafter, DraftingUnavailableError, DraftRequest
from govnav_agents.editor.heuristic import MODEL_ID as OFFLINE_MODEL
from govnav_agents.editor.heuristic import draft_offline
from govnav_agents.editor.source import SourceDoc, default_kind
from govnav_agents.llm.models import MODELS
from govnav_agents.retrieval.hybrid import HybridRetriever
from govnav_agents.runtime import doc_store
from govnav_agents.schemas import (
    DraftStatus,
    FieldCitation,
    OfficerAuthMethod,
    OfficerProfile,
    Procedure,
    ProcedureApprovalRequest,
    ProcedureDraft,
    SourceKind,
    SourceRef,
)
from govnav_agents.sl.formats import redact

log = logging.getLogger(__name__)

SL_TZ = dt.timezone(dt.timedelta(hours=5, minutes=30), "Asia/Colombo")  # no daylight saving
MAX_RECORD_BYTES = 512 * 1024
_RECORD_PATH = re.compile(r"^[A-Za-z]+(?:\[\d{1,3}\]|\.[A-Za-z]+){0,4}$")
_ROOT = re.compile(r"^[A-Za-z]+")


def sl_today() -> dt.date:
    return dt.datetime.now(SL_TZ).date()


class OfflineNeedsTextError(RuntimeError):
    """Offline mode can only read circulars that have a text layer (HTTP 503)."""


class DraftNotFoundError(KeyError):
    pass


class DraftClosedError(RuntimeError):
    """The draft was already approved or rejected (HTTP 409)."""


class DraftTooLargeError(ValueError):
    """The edited record is over the size limit (HTTP 413)."""


class DraftConflictError(RuntimeError):
    """The live record changed since the draft was made (HTTP 409)."""


class ApprovalInvalidError(ValueError):
    def __init__(self, errors: list[dict[str, Any]]) -> None:
        super().__init__("record failed validation")
        self.errors = errors


class DraftUpdate(BaseModel):
    """PUT body: the officer-edited record and its citations."""

    record: dict[str, Any]
    citations: list[FieldCitation] = Field(default_factory=list, max_length=300)


class DraftDecision(BaseModel):
    note: str | None = Field(default=None, max_length=500)


def _slug(text: str, fallback: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40].strip("-")
    return s if len(s) >= 2 else fallback


def _check_size(record: dict[str, Any]) -> None:
    if len(json.dumps(record, ensure_ascii=False).encode()) > MAX_RECORD_BYTES:
        raise DraftTooLargeError("record too large")


def _note(text: str | None) -> str | None:
    if not text or not text.strip():
        return None
    return redact(text.strip())[:500]


class EditorService:
    def __init__(self, deps: Deps, runtime_dir: Path, drafter: Drafter | None) -> None:
        self.deps = deps
        self.drafter = drafter
        self.store = doc_store(deps.settings, "drafts", runtime_dir)
        self.sources_dir = runtime_dir / "draft-sources"
        self._approve_lock = threading.Lock()  # approve() runs in a worker thread

    # -- storage ---------------------------------------------------------------------
    def _save(self, draft: ProcedureDraft) -> ProcedureDraft:
        self.store.put(draft.id, draft.model_dump(by_alias=True, mode="json"))
        return draft

    def get(self, draft_id: str) -> ProcedureDraft:
        try:
            raw = self.store.get(draft_id)
        except ValueError:
            raw = None
        if raw is None:
            raise DraftNotFoundError(draft_id)
        return ProcedureDraft.model_validate(raw)

    def all_drafts(self) -> list[ProcedureDraft]:
        drafts: list[ProcedureDraft] = []
        for raw in self.store.all():
            try:
                drafts.append(ProcedureDraft.model_validate(raw))
            except ValidationError:
                log.warning("skipped an unreadable draft file")
        return sorted(drafts, key=lambda d: d.created_at, reverse=True)

    def _store_source(self, source: SourceDoc, sha: str, pages: list[str]) -> None:
        self.sources_dir.mkdir(parents=True, exist_ok=True)
        path = self.sources_dir / f"{sha}.{source.ext}"
        if not path.exists():
            path.write_bytes(source.data)
        (self.sources_dir / f"{sha}.pages.json").write_text(
            json.dumps(pages, ensure_ascii=False), encoding="utf-8", newline=chr(10)
        )

    def _pages(self, sha: str) -> list[str]:
        path = self.sources_dir / f"{sha}.pages.json"
        if not path.is_file():
            return []
        data = json.loads(path.read_text(encoding="utf-8"))
        return [str(p) for p in data] if isinstance(data, list) else []

    def source_file(self, draft_id: str) -> tuple[Path, str]:
        draft = self.get(draft_id)
        mimes = {
            "pdf": "application/pdf",
            "png": "image/png",
            "jpg": "image/jpeg",
            "txt": "text/plain; charset=utf-8",
        }
        for ext, mime in mimes.items():
            path = self.sources_dir / f"{draft.source_sha256}.{ext}"
            if path.is_file():
                return path, mime
        raise DraftNotFoundError(draft_id)

    # -- drafting --------------------------------------------------------------------
    async def create_draft(
        self,
        *,
        source: SourceDoc,
        procedure_id: str,
        source_title: str,
        officer: OfficerProfile,
        source_url: str | None = None,
        publisher: str | None = None,
        source_kind: SourceKind | None = None,
    ) -> ProcedureDraft:
        kb = self.deps.kb
        live = kb.get_procedure(procedure_id)
        warnings: list[str] = []
        ext: ProcedureExtraction
        if self.deps.mode == "gemini":
            if self.drafter is None:
                raise DraftingUnavailableError("no online model configured")
            ext = await self.drafter(
                DraftRequest(
                    source=source,
                    procedure_hint=live.name.en if live else procedure_id.replace("-", " "),
                    revising=live is not None,
                    need_transcript=not source.has_text,
                )
            )
            model = MODELS.pro
            pages = source.pages if source.has_text else [p for p in ext.transcript]
            confidence = 1.0 if source.has_text else 0.6
            if not source.has_text:
                warnings.append(
                    "This file is a scan or photo, so quotes were checked against the AI's own reading of "
                    "the page, not a text layer. Compare each quote with the source image."
                )
            warnings.append(
                "Drafted by AI from the uploaded file. Check every field against the source before approving."
            )
        else:
            if not source.has_text:
                raise OfflineNeedsTextError("offline drafting needs a PDF with a text layer or a .txt file")
            ext, offline_warnings = draft_offline(source.pages)
            warnings += offline_warnings
            model = OFFLINE_MODEL
            pages = source.pages
            confidence = 1.0

        checks: list[CitationCheck] = []
        ignored = 0
        for c in ext.citations:
            if CITABLE_FIELD.match(c.field):
                checks.append(CitationCheck(field=c.field, page=c.page, quote=c.quote))
            else:
                ignored += 1
        if ignored:
            warnings.append(f"Ignored {ignored} citation(s) that pointed at fields the editor does not have.")
        kept, dropped_warnings = verify(checks, SourceText(pages))
        warnings += dropped_warnings

        base = live.model_dump(by_alias=True, mode="json", exclude_none=True) if live else None
        built = build_record(base, procedure_id, ext, kept, ai_translated=self.deps.mode == "gemini")
        warnings += built.warnings
        missing = uncovered(built.drafted_paths, [c.field for c in built.citations])
        if missing:
            warnings.append(
                "No source quote for: "
                + ", ".join(missing)
                + ". Check these against the circular before approving."
            )
        if live is None:
            warnings.append(
                "New procedure: fill in the category, office type, name, summary and office flow in "
                "all three languages, and add search words (synonyms) so citizens can find it."
            )

        sha = hashlib.sha256(source.data).hexdigest()
        self._store_source(source, sha, pages)
        src = SourceRef(
            id=f"{_slug(source_title, 'circular')}-{sha[:8]}",
            title=source_title.strip(),
            url=source_url or None,
            kind=source_kind or default_kind(source.type),
            publisher=(publisher or "").strip() or None,
            retrieved_at=sl_today(),
        )
        draft = ProcedureDraft(
            id=f"draft-{secrets.token_hex(5)}",
            procedure_id=procedure_id,
            base_version=live.version if live else None,
            record=built.record,
            citations=[
                FieldCitation(
                    field=c.field, source_id=src.id, page=c.page, quote=c.quote, confidence=confidence
                )
                for c in built.citations
            ],
            warnings=warnings,
            source=src,
            source_sha256=sha,
            model=model,
            status=DraftStatus.DRAFT,
            created_at=dt.datetime.now(dt.UTC),
            created_by=officer.name,
        )
        log.info(
            "draft %s for %s: %d citations kept, %d dropped, model=%s",
            draft.id,
            procedure_id,
            len(draft.citations),
            len(checks) - len(kept),
            model,
        )
        return self._save(draft)

    # -- officer edits -------------------------------------------------------------
    def _open(self, draft_id: str) -> ProcedureDraft:
        draft = self.get(draft_id)
        if draft.status is not DraftStatus.DRAFT:
            raise DraftClosedError(draft.status.value)
        return draft

    def save(self, draft_id: str, update: DraftUpdate) -> ProcedureDraft:
        draft = self._open(draft_id)
        record = dict(update.record)
        record["id"] = draft.procedure_id
        _check_size(record)
        source = SourceText(self._pages(draft.source_sha256))
        citations: list[FieldCitation] = []
        dropped: list[str] = []
        for c in update.citations:
            page = source.find(c.quote, c.page) if _RECORD_PATH.match(c.field) else None
            if page is None:
                dropped.append(c.field)
                continue
            citations.append(c.model_copy(update={"source_id": draft.source.id, "page": page}))
        warnings = list(draft.warnings)
        for f in dropped:
            msg = f"Removed a citation for {f}: its quote is not in the uploaded source."
            if msg not in warnings:
                warnings.append(msg)
        updated = draft.model_copy(update={"record": record, "citations": citations, "warnings": warnings})
        return self._save(updated)

    def reject(self, draft_id: str, decision: DraftDecision, officer: OfficerProfile) -> ProcedureDraft:
        draft = self._open(draft_id)
        updated = draft.model_copy(
            update={
                "status": DraftStatus.REJECTED,
                "decided_at": dt.datetime.now(dt.UTC),
                "decided_by": officer.name,
                "note": _note(decision.note),
            }
        )
        return self._save(updated)

    # -- approval ---------------------------------------------------------------------
    def build_final(
        self,
        draft: ProcedureDraft,
        req: ProcedureApprovalRequest,
        officer: OfficerProfile,
        live: Procedure | None = None,
    ) -> dict[str, Any]:
        record = copy.deepcopy(req.record)
        src = draft.source
        record["id"] = draft.procedure_id
        record["version"] = (draft.base_version or 0) + 1
        sources = [s for s in (record.get("sources") or []) if isinstance(s, dict)]
        if all(s.get("id") != src.id for s in sources):
            sources.append(src.model_dump(by_alias=True, mode="json", exclude_none=True))
        record["sources"] = sources
        field_sources: dict[str, list[str]] = {
            str(k): [str(x) for x in v]
            for k, v in dict(record.get("fieldSources") or {}).items()
            if isinstance(v, list)
        }
        for c in draft.citations:
            m = _ROOT.match(c.field)
            if not m:
                continue
            root = m.group(0)
            field_sources[root] = [src.id, *[x for x in field_sources.get(root, []) if x != src.id]]
        record["fieldSources"] = field_sources
        # A circular often covers only a few fields, so a sample-data label on the live record
        # carries over unless the officer explicitly clears it.
        demo = bool(live and live.verification.demo_data) if req.demo_data is None else req.demo_data
        record["verification"] = {
            "status": "approved",
            "sourceRef": src.id,
            "verifiedBy": officer.name,
            "verifiedAt": sl_today().isoformat(),
            # An access-code session is a demo officer: it can never publish a record as verified fact.
            "demoData": demo or officer.method is OfficerAuthMethod.ACCESS_CODE,
        }
        return record

    def approve(self, draft_id: str, req: ProcedureApprovalRequest, officer: OfficerProfile) -> Procedure:
        with self._approve_lock:
            return self._approve(draft_id, req, officer)

    def _approve(self, draft_id: str, req: ProcedureApprovalRequest, officer: OfficerProfile) -> Procedure:
        draft = self._open(draft_id)
        _check_size(req.record)
        kb = self.deps.kb
        live = kb.get_procedure(draft.procedure_id)
        if (live.version if live else None) != draft.base_version:
            raise DraftConflictError("the live record changed since this draft was made")
        record = self.build_final(draft, req, officer, live)
        try:
            proc = Procedure.model_validate(record)
        except ValidationError as exc:
            # Locations and messages only: never echo submitted values.
            raise ApprovalInvalidError(
                [{"loc": list(e.get("loc", ())), "msg": e.get("msg", "")} for e in exc.errors()]
            ) from None
        kb.publish_procedure(proc)
        # Close the draft as soon as the record is live, so a later failure cannot strand it.
        self._save(
            draft.model_copy(
                update={
                    "status": DraftStatus.APPROVED,
                    "decided_at": dt.datetime.now(dt.UTC),
                    "decided_by": officer.name,
                    "note": _note(req.note),
                    "record": proc.model_dump(by_alias=True, mode="json", exclude_none=True),
                }
            )
        )
        log.info("procedure %s v%d approved from draft %s", proc.id, proc.version, draft.id)
        self.refresh_retrieval()
        return proc

    def refresh_retrieval(self) -> bool:
        """Rebuild retrieval so /v1/ask sees approved records. Keeps the old index on failure."""
        try:
            self.deps.retriever = HybridRetriever(self.deps.kb.procedures(), self.deps.retriever.embedder)
        except Exception:  # embedding can fail on the network; never undo a publish
            log.exception("retrieval rebuild failed after approval; the previous index stays in use")
            return False
        return True


def coverage(draft: ProcedureDraft, path: str) -> list[FieldCitation]:
    """Citations that support ``path`` (used by tests and the list summary)."""
    return [c for c in draft.citations if covers(c.field, path)]
