"""Anti-hallucination guard: every citation quote must really be in the source text.

Quotes are compared after normalising whitespace, case, quote marks, dashes and the
zero-width joiners that Sinhala text uses, so a quote that wraps across lines in the
PDF still matches. A quote that cannot be found is dropped and the field is named in
a warning; a quote found on a different page than claimed gets the correct page.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

_WS = re.compile(r"\s+")
_TRANSLATE = str.maketrans(
    {
        "\u2018": "'",  # curly single quotes
        "\u2019": "'",
        "\u201c": '"',  # curly double quotes
        "\u201d": '"',
        "\u2013": "-",  # en dash, em dash, minus sign
        "\u2014": "-",
        "\u2212": "-",
        "\u00a0": " ",  # no-break space
        "\u200b": None,  # zero-width space, non-joiner and joiner (Sinhala conjuncts)
        "\u200c": None,
        "\u200d": None,
        "\ufeff": None,  # byte-order mark
        "\u00ad": None,  # soft hyphen
    }
)
MIN_QUOTE_CHARS = 3


def normalise(text: str) -> str:
    text = unicodedata.normalize("NFC", text).translate(_TRANSLATE)
    return _WS.sub(" ", text).strip().casefold()


@dataclass(slots=True)
class CitationCheck:
    field: str
    page: int | None
    quote: str


class SourceText:
    """Normalised page texts, for repeated quote look-ups."""

    def __init__(self, pages: list[str]) -> None:
        self.pages = [normalise(p) for p in pages]

    def find(self, quote: str, page: int | None) -> int | None:
        """The 1-based page the quote is on (preferring ``page``), or None."""
        q = normalise(quote)
        if len(q) < MIN_QUOTE_CHARS:
            return None
        if page is not None and 1 <= page <= len(self.pages) and q in self.pages[page - 1]:
            return page
        for i, text in enumerate(self.pages):
            if q in text:
                return i + 1
        return None


def verify(checks: list[CitationCheck], source: SourceText) -> tuple[list[CitationCheck], list[str]]:
    """Keep citations whose quote is in the source; return (kept, warnings)."""
    kept: list[CitationCheck] = []
    dropped: list[str] = []
    seen: set[tuple[str, int, str]] = set()
    for c in checks:
        found = source.find(c.quote, c.page)
        if found is None:
            if c.field not in dropped:
                dropped.append(c.field)
            continue
        key = (c.field, found, normalise(c.quote))
        if key in seen:
            continue
        seen.add(key)
        kept.append(CitationCheck(field=c.field, page=found, quote=c.quote.strip()))
    warnings = [
        f"Removed a citation for {f}: its quote is not in the uploaded source, so it may be made up."
        for f in dropped
    ]
    return kept, warnings


def covers(citation_field: str, path: str) -> bool:
    """True if a citation on ``citation_field`` supports the value at ``path`` (or vice versa)."""
    if citation_field == path:
        return True
    for a, b in ((citation_field, path), (path, citation_field)):
        if b.startswith(a) and b[len(a)] in ".[":
            return True
    return False


def uncovered(paths: list[str], citation_fields: list[str]) -> list[str]:
    return [p for p in paths if not any(covers(c, p) for c in citation_fields)]
