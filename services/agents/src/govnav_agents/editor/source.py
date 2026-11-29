"""Uploaded circulars: type sniffing, size limits and page text extraction.

The file type is decided from the bytes (magic numbers), never from the browser's
claimed content type. PDF text comes from PyMuPDF, page by page, so every citation
can name the page its quote is on. Images (and scanned PDFs without a text layer)
have no text to extract; only the online model can read them.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

import pymupdf

from govnav_agents.schemas import SourceKind

MAX_SOURCE_BYTES = 15 * 1024 * 1024
MAX_PAGES = 80

SourceType = Literal["pdf", "png", "jpg", "txt"]

MIME: dict[SourceType, str] = {
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
    "txt": "text/plain; charset=utf-8",
}


class UnsupportedSourceError(ValueError):
    """The upload is not a PDF, PNG, JPEG or UTF-8 text file (HTTP 415)."""


class SourceTooLargeError(ValueError):
    """The upload is over 15 MB or has too many pages (HTTP 413)."""


@dataclass(slots=True)
class SourceDoc:
    data: bytes
    type: SourceType
    pages: list[str] = field(default_factory=list)
    """Extracted text per page (index 0 = page 1). Empty strings when a page has no text layer."""

    @property
    def mime(self) -> str:
        return MIME[self.type]

    @property
    def ext(self) -> str:
        return self.type

    @property
    def has_text(self) -> bool:
        return any(p.strip() for p in self.pages)

    @property
    def is_image(self) -> bool:
        return self.type in ("png", "jpg")


def default_kind(source_type: SourceType) -> SourceKind:
    """A circular arrives as a PDF or text; a photo is usually of a notice-board notice."""
    return SourceKind.OFFICE_NOTICE if source_type in ("png", "jpg") else SourceKind.CIRCULAR


def _pdf_pages(data: bytes) -> list[str]:
    try:
        doc: Any = pymupdf.open(stream=data, filetype="pdf")  # type: ignore[no-untyped-call]
    except Exception as exc:  # PyMuPDF raises several types for damaged files
        raise UnsupportedSourceError("the PDF could not be opened") from exc
    try:
        if doc.page_count > MAX_PAGES:
            raise SourceTooLargeError(f"circulars longer than {MAX_PAGES} pages are not supported")
        return [str(doc[i].get_text("text")) for i in range(doc.page_count)]
    finally:
        doc.close()


def _text_pages(data: bytes) -> list[str]:
    if b"\x00" in data:
        raise UnsupportedSourceError("not a text file")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise UnsupportedSourceError("text files must be UTF-8") from exc
    # A form feed separates pages in plain-text exports of circulars.
    pages = text.replace("\r\n", "\n").split("\f")
    if len(pages) > MAX_PAGES:
        raise SourceTooLargeError(f"circulars longer than {MAX_PAGES} pages are not supported")
    return pages


def load_source(data: bytes, filename: str | None, content_type: str | None) -> SourceDoc:
    """Sniff and read an uploaded circular. Raises the errors above."""
    if len(data) > MAX_SOURCE_BYTES:
        raise SourceTooLargeError("the file is larger than 15 MB")
    if not data:
        raise UnsupportedSourceError("the file is empty")
    if data[:5] == b"%PDF-":
        return SourceDoc(data=data, type="pdf", pages=_pdf_pages(data))
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return SourceDoc(data=data, type="png", pages=[""])
    if data[:3] == b"\xff\xd8\xff":
        return SourceDoc(data=data, type="jpg", pages=[""])
    name = (filename or "").lower()
    if name.endswith(".txt") or (content_type or "").lower().startswith("text/plain"):
        return SourceDoc(data=data, type="txt", pages=_text_pages(data))
    raise UnsupportedSourceError("upload a PDF, PNG, JPEG or .txt file")
