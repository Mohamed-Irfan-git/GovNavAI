"""Process-wide dependencies shared by agents and tools (built once at start-up)."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Literal

from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.llm.access import GeminiAccess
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
    gemini: GeminiAccess = field(default_factory=GeminiAccess)
    """Where Gemini calls go: Vertex AI or the API key (D-034)."""


def build_deps(settings: Settings | None = None, kb: LocalKnowledgeBase | None = None) -> Deps:
    settings = settings or get_settings()
    kb = kb or LocalKnowledgeBase()
    mode = settings.effective_llm_mode
    gemini = settings.gemini_access
    if mode == "gemini" and gemini.available:
        # ADK builds its own Gemini client from the process environment.
        gemini.export_for_adk()
    embedder: Embedder
    if mode == "gemini" and gemini.available and settings.embeddings == "gemini":
        embedder = CachedEmbedder(
            GeminiEmbedder(gemini.for_embeddings(), MODELS.embedding, MODELS.embedding_dim), INDEX_DIR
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
    log.info(
        "deps ready: mode=%s gemini=%s procedures=%d embedder=%s",
        mode,
        gemini.label,
        len(kb.procedures()),
        embedder.model_id,
    )
    vision = gemini_extractor(gemini, MODELS.flash) if mode == "gemini" and gemini.available else None
    return Deps(settings=settings, kb=kb, retriever=retriever, mode=mode, vision=vision, gemini=gemini)


@lru_cache(maxsize=1)
def get_deps() -> Deps:
    return build_deps()
