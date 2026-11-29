"""Structured outputs of checklist_agent and office_agent.

These are internal agent hand-offs: the root agent validates them, gates them and
turns them into the public :class:`~govnav_agents.schemas.ChecklistItem` and
:class:`~govnav_agents.schemas.OfficeChip` values. The web app never sees them,
so they are not exported to ``packages/shared`` (like ``InfoAnswer``).
"""

from __future__ import annotations

from pydantic import Field

from govnav_agents.schemas import StrictModel


class DocumentTip(StrictModel):
    document_id: str = Field(alias="documentId", max_length=64, description="One of the document ids given.")
    tip: str = Field(min_length=1, max_length=200, description="One short, practical sentence.")


class ChecklistTips(StrictModel):
    """Output of checklist_agent: at most one tip per document, written only from the record."""

    tips: list[DocumentTip] = Field(default_factory=list, max_length=20)


class OfficeChoice(StrictModel):
    """Output of office_agent. Ids MUST come from the find_offices result (enforced in code)."""

    office_ids: list[str] = Field(
        default_factory=list,
        alias="officeIds",
        max_length=3,
        description="Up to 3 office ids from the find_offices result, best first.",
    )
    reason: str | None = Field(
        default=None, max_length=160, description="One short line on why, for the trace."
    )
