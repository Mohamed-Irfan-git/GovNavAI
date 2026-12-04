"""Print citizen-confirmed values onto an official PDF form.

Works on flat scanned forms (no AcroForm fields): each value is placed in its
reviewed, normalised bounding box from ``form_map.json``. Text is laid out with
MuPDF's HTML engine (HarfBuzz shaping), so Sinhala and Tamil conjuncts render
correctly, using embedded **Noto Sans Sinhala / Noto Sans Tamil** (SIL OFL, see
``fonts/OFL.txt``). Text shrinks to fit its box rather than overflowing onto
officer sections.
"""

from __future__ import annotations

import html
import re
import unicodedata
from pathlib import Path

import pymupdf

from govnav_agents.schemas import FieldScript, FieldType, FillMode, FormField, FormMap

FONT_DIR = Path(__file__).parent / "fonts"
_SINHALA = re.compile(r"[඀-෿]")
_TAMIL = re.compile(r"[஀-௿]")
_ZWJ = "‍"
INK = "#0b2a6b"  # ballpoint blue, so printed values read as "filled in"
_INK_RGB = (0x0B / 255, 0x2A / 255, 0x6B / 255)

_CSS = """
@font-face { font-family: govsi; src: url(NotoSansSinhala.ttf); }
@font-face { font-family: govta; src: url(NotoSansTamil.ttf); }
* { margin: 0; padding: 0; color: %(ink)s; line-height: 1.25; }
.si { font-family: govsi, sans-serif; }
.ta { font-family: govta, sans-serif; }
.lat { font-family: govsi, sans-serif; letter-spacing: 0.2px; }
"""


class FormFillError(ValueError):
    """Raised when submitted values do not match the form map."""


def script_class(text: str) -> str:
    """Pick the font by the value's script (one family cannot shape all three)."""
    if _TAMIL.search(text):
        return "ta"
    if _SINHALA.search(text):
        return "si"
    return "lat"


def render_filled_pdf(form: FormMap, pdf_bytes: bytes, values: dict[str, str]) -> bytes:
    """Return a new PDF with ``values`` (field id → text) drawn on the official form.

    Only fields the citizen may fill are accepted; officer-only and signature fields
    are rejected so nothing is ever printed where an officer must write.
    """
    by_id: dict[str, FormField] = {f.id: f for f in form.fields}
    for fid in values:
        field = by_id.get(fid)
        if field is None:
            raise FormFillError(f"unknown field {fid!r}")
        if field.fill_mode in (FillMode.OFFICER, FillMode.MANUAL):
            raise FormFillError(f"field {fid!r} must be completed by hand")

    archive = pymupdf.Archive(str(FONT_DIR))
    css = _CSS % {"ink": INK}
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        if doc.page_count != form.page_count:
            raise FormFillError("PDF page count does not match the form map")
        for fid, raw in values.items():
            text = raw.strip()
            if not text:
                continue
            field = by_id[fid]
            if field.max_chars and not field.cells:  # letter boxes check their own room after formatting
                text = text[: field.max_chars]
            page = doc[field.page]
            w, h = page.rect.width, page.rect.height
            b = field.bbox
            rect = pymupdf.Rect(b.x * w, b.y * h, (b.x + b.w) * w, (b.y + b.h) * h)
            tick = next((o.bbox for o in field.options or [] if o.bbox and o.value == text), None)
            if tick is not None:
                _draw_tick(
                    page, pymupdf.Rect(tick.x * w, tick.y * h, (tick.x + tick.w) * w, (tick.y + tick.h) * h)
                )
                continue
            if field.cells:
                _print_in_boxes(page, rect, field, text, css, archive)
                continue
            size = field.font_size or 11.0
            body = html.escape(text).replace("\n", "<br/>")
            # Multi-line fields use the form's dotted-line spacing (~1.6 x the font size).
            leading = 1.6 if field.type is FieldType.MULTILINE else 1.25
            style = f"font-size:{size}px;line-height:{leading}"
            fragment = f'<div class="{script_class(text)}" style="{style}">{body}</div>'
            # scale_low lets long values shrink (down to 50%) instead of spilling over.
            spare, _scale = page.insert_htmlbox(rect, fragment, css=css, archive=archive, scale_low=0.5)
            if spare < 0:
                raise FormFillError(f"value for {fid!r} does not fit its box")
        doc.subset_fonts()  # embed only the glyphs used: ~MBs of Noto down to a few KB
        out: bytes = doc.tobytes(garbage=3, deflate=True)
        return out
    finally:
        doc.close()


def letters(text: str) -> list[str]:
    """Split text into the letters a citizen writes one per box.

    A Sinhala or Tamil letter is a base character with its vowel signs and virama
    (combining marks), and a ZWJ joins the next consonant into the same letter
    (Sinhala rakaransaya, yansaya and touching conjuncts such as ක්‍ෂ).
    """
    out: list[str] = []
    for ch in text:
        if out and (unicodedata.category(ch).startswith("M") or ch == _ZWJ or out[-1].endswith(_ZWJ)):
            out[-1] += ch
        else:
            out.append(ch)
    return out


def box_rows(field: FormField, text: str) -> list[list[str]]:
    """Lay a value out over the field's rows of letter boxes, one letter per box.

    Dates keep their digits only (the boxes read YYYYMMDD), NIC and phone numbers
    drop spaces and dashes, and block-letter fields are upper-cased. Words wrap to
    the next row whole when they can; a space takes one empty box.
    """
    cells = field.cells or 1
    if field.type is FieldType.DATE:
        text = re.sub(r"\D", "", text)
    elif field.type in (FieldType.NIC, FieldType.PHONE):
        text = re.sub(r"[\s-]", "", text)
    if field.script is FieldScript.LATIN_CAPS:
        text = text.upper()
    words = [letters(word) for word in text.split()]
    rows: list[list[str]] = [[]]
    for word in words:
        row = rows[-1]
        need = len(word) + (1 if row else 0)
        if len(row) + need > cells and row:
            rows.append(row := [])
        elif row:
            row.append(" ")
        for letter in word:
            if len(row) == cells:
                rows.append(row := [])
            row.append(letter)
    if len(rows) > field.cell_rows:
        # Whole-word wrapping wasted boxes: fill every box in order instead.
        flat = letters(" ".join(text.split()))
        rows = [flat[i : i + cells] for i in range(0, len(flat), cells)] or [[]]
    if len(rows) > field.cell_rows:
        raise FormFillError(f"value for {field.id!r} needs more than its {cells * field.cell_rows} boxes")
    return rows


def _print_in_boxes(
    page: pymupdf.Page, rect: pymupdf.Rect, field: FormField, text: str, css: str, archive: pymupdf.Archive
) -> None:
    cells = field.cells or 1
    cw, ch = rect.width / cells, rect.height / field.cell_rows
    size = field.font_size or round(min(ch * 0.62, cw * 0.95), 1)
    for r, row in enumerate(box_rows(field, text)):
        for c, letter in enumerate(row):
            if letter == " ":
                continue
            cell = pymupdf.Rect(
                rect.x0 + c * cw, rect.y0 + r * ch, rect.x0 + (c + 1) * cw, rect.y0 + (r + 1) * ch
            )
            # Centre the letter in its box; the top pad drops it to the box's middle.
            pad = max(0.0, (ch - size * 1.25) / 2)
            style = f"font-size:{size}px;line-height:1.25;text-align:center;padding-top:{pad:.1f}px"
            fragment = f'<div class="{script_class(letter)}" style="{style}">{html.escape(letter)}</div>'
            page.insert_htmlbox(cell, fragment, css=css, archive=archive, scale_low=0.5)


def _draw_tick(page: pymupdf.Page, box: pymupdf.Rect) -> None:
    """A hand-style tick inside an answer's box (drawn as a path: no font needed)."""
    w, h = box.width, box.height
    points = [
        pymupdf.Point(box.x0 + 0.22 * w, box.y0 + 0.55 * h),
        pymupdf.Point(box.x0 + 0.42 * w, box.y0 + 0.78 * h),
        pymupdf.Point(box.x0 + 0.80 * w, box.y0 + 0.22 * h),
    ]
    page.draw_polyline(points, color=_INK_RGB, width=max(1.2, min(w, h) * 0.1), lineCap=1, lineJoin=1)


def render_preview_png(pdf_bytes: bytes, page: int = 0, dpi: int = 110) -> bytes:
    """PNG of one page (used by tests and the review loop; the web app uses PDF.js)."""
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        png: bytes = doc[page].get_pixmap(dpi=dpi).tobytes("png")
        return png
    finally:
        doc.close()
