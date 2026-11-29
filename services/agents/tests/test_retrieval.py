"""Which procedure a message names: anchors, generic messages and the gate built on them (D-030)."""

from __future__ import annotations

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
