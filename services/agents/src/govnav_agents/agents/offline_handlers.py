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
    r"^\s*(hi|hello|hey|good (morning|afternoon|evening)|thanks?|thank you|ayubowan|ayubovan|"
    r"ආයුබෝවන්|ස්තූතියි|istuti|stuti|vanakkam|வணக்கம்|நன்றி|nandri)"
    # "...how are you?" after the greeting, in each language and romanisation.
    r"([\s,!.]+(how are you|kohomada|kohomeda|කොහොමද|eppadi\s+iru\w*|epdi\s+iru\w*|"
    r"எப்படி\s+இருக்\w*|nalama\w*|நலமா\w*))?\W*$",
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
    # A follow-up keeps the procedure already in view: a message that names no procedure
    # ("enna documents venum?"), or a short one that retrieval is unsure about.
    names_none = not any(c.get("anchored") for c in candidates)
    if current and (names_none or (top["confidence"] < 0.45 and len(lowered.split()) <= 6)):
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


_TIP_MAX = 200
"""Same limit as a checklist tip. A longer note is already shown in full on the card."""


def offline_checklist(system: str, user: str) -> dict[str, Any]:
    """Offline tips are the record's own notes, word for word, and nothing else.

    A conditional-only document gets no tip: its condition is already shown, and any
    fixed advice ("take it anyway") would be wrong for some records (an online-only
    paper, an optional one). A note longer than a tip is skipped, not cut, because the
    card already shows the whole note and a shortened copy would only repeat it.
    """
    payload = extract_payload(system)
    tips: list[dict[str, str]] = []
    for doc in payload.get("documents", []):
        note = " ".join(str(doc.get("note") or "").split())
        if note and len(note) <= _TIP_MAX:
            tips.append({"documentId": doc["id"], "tip": note})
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
