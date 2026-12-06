"""Process-wide dependencies shared by agents and tools (built once at start-up)."""

from __future__ import annotations

import logging
import threading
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
    index_upgrade: threading.Thread | None = None
    """With GOVNAV_EMBEDDINGS=background: the thread building the Gemini index."""


def _upgrade_index(deps: Deps, embedder: Embedder) -> None:
    """Build the Gemini index while the n-gram index serves, then swap it in."""
    try:
        HybridRetriever(deps.kb.procedures(), embedder)  # slow part: fills the cache, waits out 429s
        # Rebuild from the current records (an officer may have published one meanwhile): cached, fast.
        deps.retriever = HybridRetriever(deps.kb.procedures(), embedder)
        log.info("search index upgraded to %s", embedder.model_id)
    except Exception as exc:  # the n-gram index keeps serving
        log.warning("Gemini index not built (%s); the n-gram index stays", type(exc).__name__)


def build_deps(settings: Settings | None = None, kb: LocalKnowledgeBase | None = None) -> Deps:
    settings = settings or get_settings()
    kb = kb or LocalKnowledgeBase()
    mode = settings.effective_llm_mode
    gemini = settings.gemini_access
    if mode == "gemini" and gemini.available:
        # ADK builds its own Gemini client from the process environment.
        gemini.export_for_adk()
    embedder: Embedder
    gemini_embeddings = mode == "gemini" and gemini.available and settings.embeddings != "ngram"
    if gemini_embeddings and settings.embeddings == "background":
        deps = Deps(
            settings=settings,
            kb=kb,
            retriever=HybridRetriever(kb.procedures(), NgramEmbedder()),
            mode=mode,
            vision=gemini_extractor(gemini, MODELS.flash),
            gemini=gemini,
        )
        slow = CachedEmbedder(
            GeminiEmbedder(gemini.for_embeddings(), MODELS.embedding, MODELS.embedding_dim, max_wait_s=900),
            INDEX_DIR,
        )
        deps.index_upgrade = threading.Thread(
            target=_upgrade_index, args=(deps, slow), name="index-upgrade", daemon=True
        )
        deps.index_upgrade.start()
        log.info(
            "deps ready: mode=%s gemini=%s; n-gram index now, Gemini index in background", mode, gemini.label
        )
        return deps
    if gemini_embeddings:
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
