"""Lay out a request letter on one A4 page, with Sinhala and Tamil shaped correctly.

Uses the same embedded Noto fonts and MuPDF HTML engine (HarfBuzz) as the form overlay. Text is
split into runs by script, so an English name inside a Sinhala sentence still renders.
"""

from __future__ import annotations

import html
import re

import pymupdf

from govnav_agents.forms.overlay import FONT_DIR
from govnav_agents.schemas import Letter

A4 = pymupdf.paper_rect("a4")
MARGIN = 56  # ~2 cm

_CSS = """
@font-face { font-family: govsi; src: url(NotoSansSinhala.ttf); }
@font-face { font-family: govta; src: url(NotoSansTamil.ttf); }
* { margin: 0; padding: 0; color: #111; font-family: govsi, sans-serif; font-size: 11pt; line-height: 1.45; }
.ta { font-family: govta, sans-serif; }
.sender { text-align: right; }
.gap { margin-top: 14pt; }
.subject { font-weight: bold; text-decoration: underline; }
p.body { text-align: justify; margin-top: 9pt; }
"""

_RUNS = re.compile(r"([஀-௿][஀-௿\s.,]*)")


def _shape(text: str) -> str:
    """Escape text and wrap Tamil runs so they use the Tamil font (the Sinhala font covers Latin)."""
    out = []
    for part in _RUNS.split(text):
        if not part:
            continue
        escaped = html.escape(part)
        out.append(f'<span class="ta">{escaped}</span>' if re.match(r"[஀-௿]", part) else escaped)
    return "".join(out)


def _lines(lines: list[str]) -> str:
    return "<br/>".join(_shape(x) for x in lines if x.strip())


def letter_html(letter: Letter) -> str:
    body = "".join(f'<p class="body">{_shape(p)}</p>' for p in letter.body if p.strip())
    return (
        f'<div class="sender">{_lines(letter.sender)}<br/>{_shape(letter.date)}</div>'
        f'<div class="gap">{_lines(letter.recipient)}</div>'
        f'<div class="gap">{_shape(letter.salutation)}</div>'
        f'<div class="gap subject">{_shape(letter.subject)}</div>'
        f"{body}"
        f'<div class="gap">{_shape(letter.closing)}</div>'
        f'<div class="gap" style="margin-top:34pt">..............................................<br/>'
        f"{_shape(letter.signature_name)}</div>"
    )


def render_letter_pdf(letter: Letter) -> bytes:
    doc = pymupdf.open()  # type: ignore[no-untyped-call]
    try:
        page = doc.new_page(width=A4.width, height=A4.height)
        rect = pymupdf.Rect(MARGIN, MARGIN, A4.width - MARGIN, A4.height - MARGIN)  # type: ignore[no-untyped-call]
        archive = pymupdf.Archive(str(FONT_DIR))  # type: ignore[no-untyped-call]
        spare, _ = page.insert_htmlbox(rect, letter_html(letter), css=_CSS, archive=archive, scale_low=0.6)
        if spare < 0:
            raise ValueError("letter too long for one page")
        doc.subset_fonts()
        out: bytes = doc.tobytes(garbage=3, deflate=True)  # type: ignore[no-untyped-call]
        return out
    finally:
        doc.close()  # type: ignore[no-untyped-call]
