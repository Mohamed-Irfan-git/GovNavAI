"""What gets printed for each field: one place for the planner (preview) and the fill route.

Money is typed as digits and printed with thousands separators ("35,000"), with the field's
``prefix`` if the form has no "Rs" printed there. A choice prints its option's ``print`` text
in the form's script, or ticks the option's own box when the form has one per answer.
Derived fields (``copyOf`` / ``sumOf``) are always recomputed here from the citizen's own
amounts, so the printed form can never disagree with itself.
"""

from __future__ import annotations

import re

from govnav_agents.schemas import FieldScript, FieldType, FormField, FormMap, Lang

_DIGITS = re.compile(r"[^\d]")


def parse_money(raw: str | None) -> int | None:
    """Whole rupees from what a citizen typed ("35,000", "Rs 35000.00", "35 000")."""
    if not raw:
        return None
    text = raw.strip().split(".")[0]  # cents are not written on these forms
    digits = _DIGITS.sub("", text)
    return int(digits) if digits else None


def format_money(amount: int) -> str:
    return f"{amount:,}"


def _print_lang(field: FormField, form: FormMap, lang: Lang | None = None) -> Lang:
    if field.script in (FieldScript.SI, FieldScript.TA, FieldScript.EN):
        return Lang(field.script.value)
    return lang if lang in form.language else form.language[0]


def choice_option(field: FormField, raw: str | None) -> str | None:
    """The chosen option's value; the first option when nothing valid was chosen."""
    options = field.options or []
    if not options:
        return None
    values = [o.value for o in options]
    return raw if raw in values else values[0]


def derived_amounts(form: FormMap, values: dict[str, str]) -> dict[str, int | None]:
    """Recompute every copyOf / sumOf field from the citizen's typed amounts."""
    out: dict[str, int | None] = {}
    for f in form.fields:
        if f.copy_of:
            out[f.id] = parse_money(values.get(f.copy_of))
        elif f.sum_of:
            parts = [parse_money(values.get(src)) for src in f.sum_of]
            known = [p for p in parts if p is not None]
            out[f.id] = sum(known) if known else None
    return out


def printed_values(form: FormMap, values: dict[str, str], lang: Lang | None = None) -> dict[str, str]:
    """Field id -> the exact text to print, from the citizen-confirmed values.

    ``lang`` picks the wording of choices on multilingual forms (e.g. ``Male`` / ``පුරුෂ``).
    """
    by_id = {f.id: f for f in form.fields}
    derived = derived_amounts(form, values)
    out: dict[str, str] = {}
    for fid, raw in values.items():
        field = by_id.get(fid)
        if field is None or field.derived:
            out[fid] = raw  # unknown ids are rejected by the renderer; derived ones are recomputed
            continue
        if field.type is FieldType.MONEY:
            amount = parse_money(raw)
            out[fid] = f"{field.prefix or ''}{format_money(amount)}" if amount is not None else ""
        elif field.type is FieldType.CHOICE:
            chosen = choice_option(field, raw)
            option = next(o for o in field.options or [] if o.value == chosen)
            if any(o.bbox for o in field.options or []):
                # Tick boxes: pass the answer on by value and the renderer ticks its box;
                # an answer without a box (e.g. "first card") ticks nothing.
                out[fid] = option.value if option.bbox else ""
            else:
                out[fid] = option.printed.get(_print_lang(field, form, lang))
        else:
            out[fid] = raw
    for fid, amount in derived.items():
        field = by_id[fid]
        out[fid] = f"{field.prefix or ''}{format_money(amount)}" if amount is not None else ""
    return out
