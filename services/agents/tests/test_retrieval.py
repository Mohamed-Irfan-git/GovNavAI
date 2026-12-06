"""Which procedure a message names: anchors, generic messages and the gate built on them (D-030)."""

from __future__ import annotations

from pathlib import Path

import pytest

from govnav_agents.agents.deps import Deps, build_deps
from govnav_agents.agents.service import AskService
from govnav_agents.retrieval.text import content_words, is_follow_up_word, words_match
from govnav_agents.schemas import AskRequest
from govnav_agents.settings import Settings


@pytest.fixture(scope="module")
def seed() -> Deps:
    """The real seed knowledge base: anchors depend on how many records share a word."""
    return build_deps(Settings(GOVNAV_LLM_MODE="offline"))


@pytest.mark.parametrize(
    ("a", "b", "same"),
    [
        ("සහතිකයට", "සහතිකය", True),  # Sinhala case ending
        ("சான்றிதழ்", "சான்றிதழை", True),  # Tamil case ending
        ("incme", "income", True),  # typo
        ("certifcate", "certificate", True),
        ("birth", "death", False),
        ("nic", "nac", False),  # short Latin words must match exactly
        ("income", "ආදායම", False),  # never across scripts
    ],
)
def test_words_match(a: str, b: str, same: bool) -> None:
    assert words_match(a, b) is same


def test_content_words_drop_function_and_follow_up_words() -> None:
    assert content_words("how much does it cost?") == []
    assert content_words("which office do I go to?") == []
    assert content_words("ගාස්තුවක් තියෙනවද?") == []
    assert content_words("enna documents venum?") == []
    assert content_words("My NIC is 199012345678") == ["nic"]
    assert is_follow_up_word("ගාස්තුවක්")


@pytest.mark.parametrize(
    "message",
    ["how much does it cost?", "I need a certificate", "certificate copy", "enna documents venum?"],
)
def test_generic_messages_name_no_procedure(seed: Deps, message: str) -> None:
    result = seed.retriever.search(message)
    assert result.generic, (result.anchors, result.unknown)


@pytest.mark.parametrize(
    ("message", "unknown"),
    [("How do I renew my passport?", "passport"), ("passport ekak ganna puluwanda?", "passport")],
)
def test_unknown_service_is_never_generic(seed: Deps, message: str, unknown: str) -> None:
    result = seed.retriever.search(message)
    assert unknown in result.unknown
    assert not result.generic


@pytest.mark.parametrize(
    ("message", "procedure"),
    [
        ("deth certificate copy for my father", "death-certificate-copy"),
        ("පදිංචි සහතිකයට ගාස්තුවක් තියෙනවද?", "residence-certificate"),
        ("My daughter just turned 15. How does she apply for an NIC?", "nic-application"),
    ],
)
def test_named_procedure_leads(seed: Deps, message: str, procedure: str) -> None:
    result = seed.retriever.search(message)
    assert result.top is not None and result.top.anchored
    assert procedure in result.anchors
    assert result.top.procedure_id in result.anchors


async def _turns(deps: Deps, *messages: str) -> list[tuple[str, str | None]]:
    service = AskService(deps)
    session: str | None = None
    out: list[tuple[str, str | None]] = []
    for message in messages:
        resp = await service.ask(AskRequest(message=message, session_id=session))
        session = resp.session_id
        out.append((resp.card.kind, getattr(resp.card, "procedure_id", None)))
    return out


async def test_generic_follow_up_keeps_the_procedure_in_view(seed: Deps) -> None:
    turns = await _turns(seed, "I need a death certificate copy", "how much does it cost?")
    assert turns[1] == ("answer", "death-certificate-copy")


async def test_generic_first_message_asks_instead_of_guessing(seed: Deps) -> None:
    [(kind, _)] = await _turns(seed, "I need a certificate")
    assert kind == "decline"


async def test_unknown_service_after_a_procedure_declines(seed: Deps) -> None:
    turns = await _turns(seed, "mata income certificate ekak ona", "passport ekak ganna puluwanda?")
    assert turns[1][0] == "decline"


async def test_named_switch_moves_to_the_new_procedure(seed: Deps) -> None:
    turns = await _turns(seed, "I want an income certificate", "and a copy of my marriage certificate?")
    assert turns[1] == ("answer", "marriage-certificate-copy")


@pytest.mark.parametrize("message", ["ayubowan, kohomada?", "vanakkam, eppadi irukeenga?", "Good morning!"])
async def test_romanised_greetings(seed: Deps, message: str) -> None:
    [(kind, _)] = await _turns(seed, message)
    assert kind == "greeting"


def test_retry_delay_reads_googles_hint() -> None:
    from govnav_agents.retrieval.embeddings import retry_delay

    assert retry_delay("Quota exceeded ... Please retry in 11.408547757s.", default=5) == pytest.approx(
        12.4, 0.01
    )
    assert retry_delay("no hint here", default=5) == 5
    assert retry_delay("Please retry in 300s.", default=5) == 65.0  # capped


def test_gemini_embedder_waits_out_rate_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from google.genai import errors

    from govnav_agents.retrieval.embeddings import GeminiEmbedder

    slept: list[float] = []
    emb = GeminiEmbedder("test-key", "gemini-embedding-001", 4, batch_size=2, sleep=slept.append)
    calls = {"n": 0}

    def fake_embed(**kw: object) -> SimpleNamespace:
        calls["n"] += 1
        if calls["n"] == 1:
            raise errors.ClientError(
                429, {"error": {"message": "Please retry in 3s.", "status": "RESOURCE_EXHAUSTED"}}
            )
        n = len(kw["contents"])  # type: ignore[arg-type]
        return SimpleNamespace(embeddings=[SimpleNamespace(values=[1.0, 0, 0, 0])] * n)

    monkeypatch.setattr(emb._client.models, "embed_content", fake_embed)
    out = emb.embed(["a", "b", "c"], "RETRIEVAL_DOCUMENT")
    assert out.shape == (3, 4)
    assert slept == [4.0]


def test_service_starts_on_ngram_when_gemini_embeddings_fail(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from govnav_agents.agents import deps as deps_module
    from govnav_agents.retrieval import embeddings

    monkeypatch.setattr(deps_module, "INDEX_DIR", tmp_path)  # no cached vectors to fall back on
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    def boom(self: object, texts: list[str], task: str) -> None:
        raise RuntimeError("quota")

    monkeypatch.setattr(embeddings.GeminiEmbedder, "embed", boom)
    deps = build_deps(Settings(GOVNAV_LLM_MODE="gemini", GEMINI_API_KEY="test-key"))
    assert deps.retriever.embedder.model_id.startswith("ngram")


def test_gemini_mode_hands_the_settings_key_to_adk(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    import os

    from govnav_agents.agents import deps as deps_module
    from govnav_agents.retrieval import embeddings

    monkeypatch.setattr(deps_module, "INDEX_DIR", tmp_path)

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.setattr(embeddings.GeminiEmbedder, "embed", lambda *a: (_ for _ in ()).throw(RuntimeError()))
    build_deps(Settings(GOVNAV_LLM_MODE="gemini", GEMINI_API_KEY="key-from-dotenv"))
    assert os.environ["GEMINI_API_KEY"] == "key-from-dotenv"


class _FailingAfterIndex:
    """Gemini-shaped embedder that indexes fine, then fails like spent credits do."""

    model_id = "gemini-embedding-test"
    dim = 2048

    def __init__(self) -> None:
        from govnav_agents.retrieval.embeddings import NgramEmbedder

        self._inner = NgramEmbedder(self.dim)
        self.down = False

    def embed(self, texts: list[str], task: str):  # type: ignore[no-untyped-def]
        if self.down:
            raise RuntimeError("403 billing disabled")
        return self._inner.embed(texts, task)  # type: ignore[arg-type]


def test_search_survives_query_embedding_failure(seed: Deps) -> None:
    from govnav_agents.retrieval.hybrid import HybridRetriever

    embedder = _FailingAfterIndex()
    retriever = HybridRetriever(seed.kb.procedures(), embedder)
    embedder.down = True
    result = retriever.search("How do I get an income certificate?")
    assert result.hits[0].procedure_id == "income-certificate"
    assert "dense: n-gram fallback" in result.notes


def test_ngram_embeddings_setting_keeps_gemini_for_answers() -> None:
    deps = build_deps(
        Settings(GOVNAV_LLM_MODE="gemini", GEMINI_API_KEY="test-key", GOVNAV_EMBEDDINGS="ngram")
    )
    assert deps.mode == "gemini"
    assert deps.retriever.embedder.model_id.startswith("ngram")


def test_background_embeddings_serve_at_once_then_upgrade(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import govnav_agents.agents.deps as deps_module

    class FakeGemini(_FailingAfterIndex):
        def __init__(self, *args: object, **kwargs: object) -> None:
            super().__init__()

    monkeypatch.setattr(deps_module, "GeminiEmbedder", FakeGemini)
    monkeypatch.setattr(deps_module, "INDEX_DIR", tmp_path)
    deps = build_deps(
        Settings(GOVNAV_LLM_MODE="gemini", GEMINI_API_KEY="test-key", GOVNAV_EMBEDDINGS="background")
    )
    assert deps.mode == "gemini" and deps.index_upgrade is not None
    deps.index_upgrade.join(timeout=60)
    assert deps.retriever.embedder.model_id == "gemini-embedding-test"
    assert (
        deps.retriever.search("How do I get an income certificate?").hits[0].procedure_id
        == "income-certificate"
    )
