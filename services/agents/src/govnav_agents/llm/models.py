"""The ONE place model IDs are configured.

Confirmed against the Gemini API model list on 2026-11-24 (re-check with
``uv run python -m govnav_agents.scripts.list_models`` once a key is available).
Voice model IDs re-checked on 2026-11-28 against the Gemini API docs (Live API
capabilities, speech generation and the model pages). Each ID can be overridden
with an environment variable for quick swaps.
"""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class ModelConfig:
    flash: str
    """Routing, plain-language replies, document-to-profile, purpose wording."""
    pro: str
    """Form Studio field detection, procedure drafting from circulars."""
    embedding: str
    """Retrieval over the verified knowledge base."""
    embedding_dim: int
    live: str
    """Real-time voice input (Gemini Live API, native audio; lists Sinhala and Tamil)."""
    tts: str
    """Read-aloud (Gemini TTS; lists Sinhala, Tamil and English)."""
    transcribe: str
    """Recorded voice clips -> text (audio understanding with structured output).

    Defaults to the Flash model: the dedicated ``gemini-3.5-transcribe`` model does not
    list Sinhala or Tamil yet, while Flash audio understanding handles all three."""


_FLASH = os.environ.get("GOVNAV_MODEL_FLASH", "gemini-3.8-flash")

MODELS = ModelConfig(
    flash=_FLASH,
    pro=os.environ.get("GOVNAV_MODEL_PRO", "gemini-3.1-pro-preview"),
    embedding=os.environ.get("GOVNAV_MODEL_EMBEDDING", "gemini-embedding-001"),
    embedding_dim=int(os.environ.get("GOVNAV_EMBEDDING_DIM", "768")),
    live=os.environ.get("GOVNAV_MODEL_LIVE", "gemini-3.8-live"),
    tts=os.environ.get("GOVNAV_MODEL_TTS", "gemini-3.8-flash-tts"),
    transcribe=os.environ.get("GOVNAV_MODEL_TRANSCRIBE", _FLASH),
)
