"""Queue status set at the counter (Normal / Busy), persisted as runtime state.

The officer's toggle is runtime state, not reviewed knowledge-base content, so it lives
in a :class:`~govnav_agents.runtime.JsonDocStore` (one document per office) and is
re-applied to the in-memory knowledge base at start-up.

A "busy" status is a statement about *today*: it expires at the end of that Sri Lanka
day (midnight, UTC+05:30) and then reads as normal, so a status nobody switched off
never misleads tomorrow's visitors.
"""

from __future__ import annotations

import datetime as dt
import logging
from collections.abc import Callable, Iterator
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.runtime import JsonDocStore
from govnav_agents.schemas import Office, QueueStatus

log = logging.getLogger(__name__)

SL_TZ = dt.timezone(dt.timedelta(hours=5, minutes=30), "Asia/Colombo")

Clock = Callable[[], dt.datetime]


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


class QueueRecord(BaseModel):
    """What is persisted per office. ``by`` is the officer's display name, never a citizen's."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    office_id: str = Field(alias="officeId", max_length=64)
    status: QueueStatus
    updated_at: dt.datetime = Field(alias="updatedAt")
    by: str = Field(max_length=120)


def busy_expires_at(updated_at: dt.datetime) -> dt.datetime:
    """The first instant of the Sri Lanka day after ``updated_at`` (as UTC)."""
    if updated_at.tzinfo is None:
        updated_at = updated_at.replace(tzinfo=dt.UTC)
    local_day = updated_at.astimezone(SL_TZ).date()
    midnight = dt.datetime.combine(local_day + dt.timedelta(days=1), dt.time(0), tzinfo=SL_TZ)
    return midnight.astimezone(dt.UTC)


def effective_status(status: QueueStatus, updated_at: dt.datetime | None, now: dt.datetime) -> QueueStatus:
    """``busy`` set on an earlier Sri Lanka day reads as ``normal``."""
    if status is QueueStatus.BUSY and updated_at is not None and now >= busy_expires_at(updated_at):
        return QueueStatus.NORMAL
    return status


class QueueBook:
    """Sets, persists, reloads and reads office queue statuses.

    Creating a book installs :meth:`view` as the knowledge base's office view, so every
    ``kb.offices()`` / ``kb.get_office()`` / ``kb.offices_for()`` caller sees an expired
    "busy" as normal without knowing about this module.
    """

    def __init__(self, kb: LocalKnowledgeBase, store: JsonDocStore, clock: Clock = utcnow) -> None:
        self.kb = kb
        self.store = store
        self.clock = clock
        kb.set_office_view(self.view)

    def _records(self) -> Iterator[Any]:
        """Each persisted document, read one by one so a corrupt file never hides the rest.

        This runs during service start-up, so a truncated or hand-edited file must be
        skipped (and logged) rather than abort the whole service.
        """
        folder = self.store.folder
        try:
            names = sorted(p.stem for p in folder.glob("*.json")) if folder.is_dir() else []
        except OSError:
            log.warning("skipping unreadable queue status records")
            return
        for name in names:
            try:
                yield self.store.get(name)
            except (ValueError, OSError):  # JSONDecodeError and UnicodeDecodeError are ValueErrors
                log.warning("skipping an unreadable queue status record")

    def load(self) -> int:
        """Re-apply persisted statuses to the knowledge base. Returns how many were applied."""
        applied = 0
        for doc in self._records():
            try:
                rec = QueueRecord.model_validate(doc)
            except ValidationError:
                log.warning("skipping an unreadable queue status record")
                continue
            if self.kb.get_office(rec.office_id) is None:
                continue  # office removed from the knowledge base since
            self.kb.set_queue_status(rec.office_id, rec.status, rec.updated_at)
            applied += 1
        return applied

    def set(self, office_id: str, status: QueueStatus, officer_name: str) -> Office:
        """Persist the officer's toggle and apply it. Raises ``KeyError`` for an unknown office."""
        if self.kb.get_office(office_id) is None:
            raise KeyError(office_id)
        now = self.clock().astimezone(dt.UTC).replace(microsecond=0)
        rec = QueueRecord(office_id=office_id, status=status, updated_at=now, by=officer_name[:120])
        self.store.put(office_id, rec.model_dump(by_alias=True, mode="json"))
        office = self.kb.set_queue_status(office_id, status, now)
        # Office id and status only: no officer or citizen details in logs.
        log.info("queue status for %s set to %s", office_id, status.value)
        return self.view(office)

    def view(self, office: Office) -> Office:
        """The office as citizens should see it now (an expired "busy" reads as normal)."""
        status = effective_status(office.queue_status, office.queue_updated_at, self.clock())
        if status is office.queue_status:
            return office
        return office.model_copy(update={"queue_status": status})
