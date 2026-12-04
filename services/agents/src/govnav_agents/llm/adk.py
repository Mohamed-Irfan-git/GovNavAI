"""How our ADK agents talk to Gemini: one quick retry and a per-call time limit (D-032).

A citizen should never wait on an overloaded model. Gemini's transient errors (429/500/503)
get one fast retry; anything slower hits the time limit, and the deterministic fallbacks
(rule-based router, verified template answer) take over.
"""

from __future__ import annotations

from google.adk.models.base_llm import BaseLlm
from google.adk.models.google_llm import Gemini
from google.genai import types

from govnav_agents.llm.models import MODELS

RETRY = types.HttpRetryOptions(
    attempts=2, initial_delay=1.0, max_delay=3.0, http_status_codes=[429, 500, 503]
)
DEFAULT_TIMEOUT_S = 12.0


def gemini_model(model_id: str) -> BaseLlm:
    return Gemini(model=model_id, retry_options=RETRY)


def thinking_config() -> types.ThinkingConfig | None:
    """Low thinking for citizen-facing calls, unless GOVNAV_GEMINI_THINKING says otherwise (D-037)."""
    return types.ThinkingConfig(thinking_level=MODELS.thinking) if MODELS.thinking else None


def generation_config(
    temperature: float, timeout_s: float = DEFAULT_TIMEOUT_S
) -> types.GenerateContentConfig:
    return types.GenerateContentConfig(
        temperature=temperature,
        http_options=types.HttpOptions(timeout=int(timeout_s * 1000)),
        thinking_config=thinking_config(),
    )
