"""Process-wide dependencies shared by agents and tools (built once at start-up)."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.llm.models import MODELS
from govnav_agents.paths import INDEX_DIR
from govnav_agents.profile.extract import Extractor, gemini_extractor
from govnav_agents.retrieval.embeddings import CachedEmbedder, Embedder, GeminiEmbedder, NgramEmbedder
from govnav_agents.retrieval.hybrid import HybridRetriever
from govnav_agents.settings import Settings, get_settings

log = logging.getLogger(__name__)


@dataclass(slots=True)
class Deps:
    settings: Settings
    kb: LocalKnowledgeBase
    retriever: HybridRetriever
    mode: Literal["gemini", "offline"]
    vision: Extractor | None = None


def build_deps(settings: Settings | None = None, kb: LocalKnowledgeBase | None = None) -> Deps:
    settings = settings or get_settings()
    kb = kb or LocalKnowledgeBase()
    mode = settings.effective_llm_mode
    if mode == "gemini" and settings.gemini_api_key and not os.environ.get("GOOGLE_API_KEY"):
        # ADK builds its own Gemini client from the process environment, while Settings may
        # have read the key from .env. Hand it over so the agents use the same key.
        os.environ.setdefault("GEMINI_API_KEY", settings.gemini_api_key)
    embedder: Embedder
    if mode == "gemini" and settings.gemini_api_key:
        embedder = CachedEmbedder(
            GeminiEmbedder(settings.gemini_api_key, MODELS.embedding, MODELS.embedding_dim), INDEX_DIR
        )
    else:
        embedder = NgramEmbedder()
    try:
        retriever = HybridRetriever(kb.procedures(), embedder)
    except Exception as exc:  # quota or network trouble must not stop the service
        if isinstance(embedder, NgramEmbedder):
            raise
        log.warning(
            "Gemini embeddings unavailable (%s); retrieval falls back to the n-gram embedder. "
            "Restart later to resume (finished batches are cached).",
            type(exc).__name__,
        )
        embedder = NgramEmbedder()
        retriever = HybridRetriever(kb.procedures(), embedder)
    log.info("deps ready: mode=%s procedures=%d embedder=%s", mode, len(kb.procedures()), embedder.model_id)
    vision = (
        gemini_extractor(settings.gemini_api_key, MODELS.flash)
        if mode == "gemini" and settings.gemini_api_key
        else None
    )
    return Deps(settings=settings, kb=kb, retriever=retriever, mode=mode, vision=vision)


@lru_cache(maxsize=1)
def get_deps() -> Deps:
    return build_deps()
