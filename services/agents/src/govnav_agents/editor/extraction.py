"""What a drafter (Gemini Pro or the offline heuristic) extracts from a circular.

Both drafters produce the same :class:`ProcedureExtraction`, so one code path turns
it into a draft record and checks every citation. This model is also the Gemini
``response_schema``, which is why it uses plain ``BaseModel`` with snake_case names.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field

# Record paths a citation may point at. Indexed paths refer to positions in the
# extraction's own lists; they are re-numbered when merged into the live record.
CITABLE_FIELD = re.compile(
    r"^(?:name|summary|officeType|officeFlow|eligibility"
    r"|fee(?:\.(?:amountLkr|isFree|text))?"
    r"|processingTime(?:\.(?:minDays|maxDays|text))?"
    r"|requiredDocuments\[\d{1,3}\](?:\.(?:name|note|conditional))?"
    r"|steps\[\d{1,3}\])$"
)


class ExtractedText(BaseModel):
    """Text in each language. Only the circular's own language is quoted; others are AI drafts."""

    en: str | None = Field(default=None, max_length=1200)
    si: str | None = Field(default=None, max_length=1200)
    ta: str | None = Field(default=None, max_length=1200)


class ExtractedDocument(BaseModel):
    name: ExtractedText
    note: ExtractedText | None = None
    conditional: ExtractedText | None = Field(
        default=None, description="When the document is needed, if the circular says it is not always needed"
    )


class ExtractedCitation(BaseModel):
    field: str = Field(
        max_length=120,
        description=(
            "Record path: name, summary, officeType, officeFlow, fee.amountLkr, fee.isFree, fee.text, "
            "processingTime.minDays, processingTime.maxDays, processingTime.text, requiredDocuments[N], "
            "eligibility, steps[N] (N is the 0-based position in your own list)"
        ),
    )
    page: int | None = Field(default=None, ge=1, description="1-based page number")
    quote: str = Field(max_length=500, description="Exact words copied from the circular, unchanged")


class ProcedureExtraction(BaseModel):
    source_language: Literal["en", "si", "ta"] | None = Field(
        default=None, description="Main language the circular is written in"
    )
    name: ExtractedText | None = None
    summary: ExtractedText | None = None
    office_type: Literal["GN", "DS", "DISTRICT", "RGD", "DRP", "LAND_REGISTRY", "OTHER"] | None = None
    office_flow: ExtractedText | None = None
    fee_amount_lkr: int | None = Field(default=None, ge=0)
    fee_is_free: bool | None = None
    fee_text: ExtractedText | None = None
    min_days: int | None = Field(default=None, ge=0, le=3650)
    max_days: int | None = Field(default=None, ge=0, le=3650)
    processing_text: ExtractedText | None = None
    required_documents: list[ExtractedDocument] = Field(default_factory=list, max_length=60)
    eligibility: ExtractedText | None = None
    steps: list[ExtractedText] = Field(default_factory=list, max_length=40)
    citations: list[ExtractedCitation] = Field(default_factory=list, max_length=200)
    transcript: list[str] = Field(
        default_factory=list,
        max_length=80,
        description="Only when asked: the full text of each page, exactly as printed",
    )
