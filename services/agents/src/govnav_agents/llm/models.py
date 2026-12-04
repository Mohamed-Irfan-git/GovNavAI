"""The ONE place model IDs are configured.

Confirmed against the Gemini API model list on 2026-11-24 (re-check with
``uv run python -m govnav_agents.scripts.list_models`` once a key is available).
Voice model IDs re-checked on 2026-11-28 against the Gemini API docs (Live API
capabilities, speech generation and the model pages). Each ID can be overridden
with an environment variable, or the same name in the repo's ``.env``, for quick swaps
(for example ``GOVNAV_MODEL_FLASH`` when a model is overloaded).
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass

from dotenv import dotenv_values

from govnav_agents.paths import REPO_ROOT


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
    thinking: str
    """Thinking level for fast, citizen-facing calls (agents, letters, transcription).

    ``low`` takes a Flash answer from ~5 s to ~2 s with the same grounded result (D-037);
    an empty value keeps each model's own default."""


def _env(name: str, default: str) -> str:
    """An override from the environment, else from the repo's .env (like Settings), else the default."""
    if name in os.environ:
        return os.environ[name]
    return _DOTENV.get(name) or default


# Tests stay independent of a developer's .env (see tests/conftest.py).
_DOTENV = (
    {}
    if "pytest" in sys.modules
    else {k: v for k, v in dotenv_values(REPO_ROOT / ".env").items() if k.startswith("GOVNAV_") and v}
)
_FLASH = _env("GOVNAV_MODEL_FLASH", "gemini-3.8-flash")

MODELS = ModelConfig(
    flash=_FLASH,
    pro=_env("GOVNAV_MODEL_PRO", "gemini-3.1-pro-preview"),
    embedding=_env("GOVNAV_MODEL_EMBEDDING", "gemini-embedding-001"),
    embedding_dim=int(_env("GOVNAV_EMBEDDING_DIM", "768")),
    live=_env("GOVNAV_MODEL_LIVE", "gemini-3.8-live"),
    tts=_env("GOVNAV_MODEL_TTS", "gemini-3.8-flash-tts"),
    transcribe=_env("GOVNAV_MODEL_TRANSCRIBE", _FLASH),
    thinking=_env("GOVNAV_GEMINI_THINKING", "low"),
)
