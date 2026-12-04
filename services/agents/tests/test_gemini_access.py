"""Gemini access: Vertex AI on the project, or the API key (D-034)."""

from __future__ import annotations

import pytest

from govnav_agents.llm.access import GeminiAccess, gemini_client
from govnav_agents.settings import Settings


def _settings(**env: object) -> Settings:
    return Settings(_env_file=None, **env)  # type: ignore[call-arg]


def test_vertex_needs_the_flag_and_a_project() -> None:
    s = _settings(GOVNAV_GEMINI_VERTEX=True, GOOGLE_CLOUD_PROJECT="gdp-event-fjjj33")
    assert s.gemini_access == GeminiAccess(vertex_project="gdp-event-fjjj33", vertex_location="global")
    assert s.gemini_access.label == "vertex"
    # No key at all, yet Gemini is available: the service account pays through Vertex AI.
    assert s.effective_llm_mode == "gemini"

    assert _settings(GOOGLE_CLOUD_PROJECT="p").gemini_access.label == "none"
    assert _settings(GOVNAV_GEMINI_VERTEX=True).effective_llm_mode == "offline"  # no project
    assert _settings(GEMINI_API_KEY="k").gemini_access.label == "api-key"


def test_embeddings_can_use_a_closer_region() -> None:
    s = _settings(
        GOVNAV_GEMINI_VERTEX=True, GOOGLE_CLOUD_PROJECT="p", GOVNAV_VERTEX_EMBEDDING_LOCATION="asia-south1"
    )
    assert s.gemini_access.vertex_location == "global"  # generative models
    assert s.gemini_access.for_embeddings().vertex_location == "asia-south1"
    key_only = _settings(GEMINI_API_KEY="k", GOVNAV_VERTEX_EMBEDDING_LOCATION="asia-south1").gemini_access
    assert key_only.for_embeddings() is key_only  # no region on the API-key path


def test_clients_go_where_they_are_told(monkeypatch: pytest.MonkeyPatch) -> None:
    # ADK's environment may say Vertex AI; the API-key client must still be the Gemini API.
    monkeypatch.setenv("GOOGLE_GENAI_USE_VERTEXAI", "TRUE")
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "p")
    both = GeminiAccess(api_key="k", vertex_project="p", vertex_location="global")
    assert both.client().vertexai is True
    assert both.key_client().vertexai is False
    assert gemini_client("k").vertexai is False  # a plain string is an API key
    with pytest.raises(RuntimeError):
        GeminiAccess(vertex_project="p").key_client()


def test_adk_is_pointed_at_vertex(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GOOGLE_CLOUD_LOCATION", "asia-south1")  # Cloud Run region, not a Gemini one
    GeminiAccess(vertex_project="gdp-event-fjjj33").export_for_adk()
    import os

    assert os.environ["GOOGLE_GENAI_USE_VERTEXAI"] == "TRUE"
    assert os.environ["GOOGLE_CLOUD_PROJECT"] == "gdp-event-fjjj33"
    assert os.environ["GOOGLE_CLOUD_LOCATION"] == "global"


def test_voice_streaming_needs_a_key_but_clips_do_not() -> None:
    from govnav_agents.agents.deps import Deps
    from govnav_agents.voice.api import build_service

    def service(access: GeminiAccess) -> object:
        deps = Deps.__new__(Deps)
        deps.mode = "gemini"
        deps.gemini = access
        return build_service(deps)

    vertex_only = service(GeminiAccess(vertex_project="p"))
    assert vertex_only.mode == "gemini"  # type: ignore[attr-defined]
    assert vertex_only.token_minter is None  # type: ignore[attr-defined]
    assert vertex_only.transcriber is not None  # type: ignore[attr-defined]
    with_key = service(GeminiAccess(api_key="k", vertex_project="p"))
    assert with_key.token_minter is not None  # type: ignore[attr-defined]
