"""Deterministic handlers for :class:`~govnav_agents.llm.offline.OfflineLlm`."""

from __future__ import annotations

import re
from typing import Any

from govnav_agents.llm.offline import OfflineTurn, ToolCall, extract_payload
from govnav_agents.sl.language import detect_language

_INTENT_CUES: dict[str, tuple[str, ...]] = {
    "checklist": (
        "document",
        "documents",
        "bring",
        "lekhana",
        "lekana",
        "ලේඛන",
        "ලියකියවිලි",
        "ஆவண",
        "aavanam",
        "avanangal",
        "checklist",
    ),
    "form": ("form", "forms", "pooraya", "poramaya", "පෝරම", "படிவ", "padivam", "fill"),
    "office": (
        "where",
        "office",
        "kantoruwa",
        "kaaryalaya",
        "කාර්යාල",
        "කොහෙද",
        "kohe",
        "kohed",
        "அலுவலக",
        "enge",
        "engae",
        "hours",
        "open",
    ),
}
_GREETING = re.compile(
    r"^\s*(hi|hello|hey|thanks?|thank you|ayubowan|ආයුබෝවන්|ස්තූතියි|vanakkam|வணக்கம்|நன்றி)\W*$",
    re.I,
)


def offline_route(system: str, user: str) -> dict[str, Any]:
    payload = extract_payload(system)
    candidates: list[dict[str, Any]] = payload.get("candidates", [])
    current = payload.get("current_procedure")
    guess = detect_language(user)
    base = {"language": guess.language.value, "inputVariety": guess.variety.value, "purpose": None}

    if _GREETING.match(user):
        return {**base, "intent": "greeting", "procedureId": None, "confidence": 0.95, "reason": "greeting"}

    lowered = user.lower()
    intent = "procedure_info"
    for name, cues in _INTENT_CUES.items():
        if any(c in lowered for c in cues):
            intent = name
            break

    if not candidates:
        return {
            **base,
            "intent": "out_of_scope",
            "procedureId": None,
            "confidence": 0.0,
            "reason": "no candidates",
        }
    top = candidates[0]
    # A short follow-up ("what's the fee?") keeps the procedure already in view.
    if current and top["confidence"] < 0.45 and len(lowered.split()) <= 6:
        chosen = next((c for c in candidates if c["id"] == current), None)
        if chosen:
            return {
                **base,
                "intent": intent,
                "procedureId": current,
                "confidence": 0.6,
                "reason": "follow-up on current procedure",
            }
    return {
        **base,
        "intent": intent,
        "procedureId": top["id"],
        "confidence": float(top["confidence"]),
        "reason": f"top retrieval candidate ({top['confidence']:.2f})",
    }


_TEMPLATES = {
    "en": "You can get the {procedure} through the {office}. Fee: {fee}. Usually takes {time}.",
    "si": "{procedure} {office} හරහා ලබා ගත හැක. ගාස්තුව: {fee}. සාමාන්‍යයෙන් {time}.",
    "ta": "{procedure} {office} மூலம் பெறலாம். கட்டணம்: {fee}. பொதுவாக {time}.",
}
_SAMPLE_NOTE = {
    "en": " These details are sample data; please confirm with the office.",
    "si": " මෙම තොරතුරු නියැදි දත්ත වේ; කරුණාකර කාර්යාලයෙන් තහවුරු කරගන්න.",
    "ta": " இவை மாதிரித் தரவுகள்; அலுவலகத்தில் உறுதிப்படுத்துங்கள்.",
}
_FOLLOW_UP = {
    "en": "Shall I find and fill the official form for you?",
    "si": "මම ඔබ වෙනුවෙන් නිල පෝරමය සොයා පුරවන්නද?",
    "ta": "அதிகாரப்பூர்வ படிவத்தைக் கண்டுபிடித்து நிரப்பட்டுமா?",
}


def offline_info(system: str, user: str) -> dict[str, Any]:
    payload = extract_payload(system)
    facts: dict[str, Any] = payload["facts"]
    lang = payload.get("lang", "en")
    text = _TEMPLATES[lang].format(
        procedure=facts["procedure"],
        office=facts["office"],
        fee=facts["fee"],
        time=facts["processing_time"],
    )
    if facts.get("sample_data"):
        text += _SAMPLE_NOTE[lang]
    return {"text": text, "followUp": _FOLLOW_UP[lang] if facts.get("form_codes") else None}


# A conditional document is shown with its condition right above the tip, so the tip
# only adds the practical advice: when in doubt, bring it (a missing paper costs a trip).
_CONDITION_TIP = {
    "en": "Only needed in that case. If you are not sure, take it with you anyway.",
    "si": "ඒ අවස්ථාවට විතරයි මේක ඕනේ. විශ්වාස නැත්නම්, කොහොමත් අරන් යන්න.",
    "ta": "அந்த நிலையில் மட்டுமே இது தேவை. உறுதியில்லையென்றால், எப்படியும் கொண்டு செல்லுங்கள்.",
}
_TIP_MAX = 200


def _clip(text: str) -> str:
    """Shorten to the tip limit at a word boundary, so no number is cut in half."""
    text = " ".join(text.split())
    if len(text) <= _TIP_MAX:
        return text
    cut = text[: _TIP_MAX - 1]
    if " " in cut:
        cut = cut[: cut.rindex(" ")]
    return cut.rstrip(" ,;:") + "…"


def offline_checklist(system: str, user: str) -> dict[str, Any]:
    """Tips copied from the record: a document's note, else advice on its condition."""
    payload = extract_payload(system)
    lang = payload.get("lang", "en")
    tips: list[dict[str, str]] = []
    for doc in payload.get("documents", []):
        if doc.get("note"):
            tips.append({"documentId": doc["id"], "tip": _clip(doc["note"])})
        elif doc.get("conditional"):
            tips.append({"documentId": doc["id"], "tip": _CONDITION_TIP.get(lang, _CONDITION_TIP["en"])})
    return {"tips": tips}


def offline_office(turn: OfflineTurn) -> ToolCall | dict[str, Any]:
    """Call find_offices once, then pick its top three (it already ranks them)."""
    payload = extract_payload(turn.system)
    result = turn.last("find_offices")
    if result is None:
        return ToolCall("find_offices", {"procedure_id": payload.get("procedure_id", "")})
    offices: list[dict[str, Any]] = result.get("offices") or []
    chosen = [o["id"] for o in offices[:3]]
    how = result.get("sorted_by", "office_type")
    return {
        "officeIds": chosen,
        "reason": f"top {len(chosen)} of {len(offices)} by {how}" if chosen else "no office found",
    }
