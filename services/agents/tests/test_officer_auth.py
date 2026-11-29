"""Officer sign-in: Google (Firebase ID token) with an allow-list, plus the access-code fallback."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from govnav_agents.agents.deps import Deps, build_deps
from govnav_agents.api.main import create_app
from govnav_agents.api.officer import ACCESS_CODE_NAME
from govnav_agents.kb.repository import LocalKnowledgeBase
from govnav_agents.settings import Settings

GOOD = {
    "iss": "https://securetoken.google.com/govnav-test",
    "email": "officer@kuruwita.gov.lk",
    "email_verified": True,
    "name": "W. A. Perera",
    "firebase": {"sign_in_provider": "google.com"},
}


def _fake_verifier(token: str) -> dict[str, Any]:
    tokens = {
        "good": GOOD,
        "unverified": {**GOOD, "email_verified": False},
        "not-listed": {**GOOD, "email": "someone@gmail.com"},
        "password-provider": {**GOOD, "firebase": {"sign_in_provider": "password"}},
    }
    if token not in tokens:
        raise ValueError("invalid token")
    return tokens[token]


def _client(kb: LocalKnowledgeBase, **env: Any) -> Iterator[TestClient]:
    deps: Deps = build_deps(Settings(GOVNAV_LLM_MODE="offline", **env), kb)
    app = create_app(deps)
    with TestClient(app) as client:
        app.state.officer_verifier = _fake_verifier
        yield client


@pytest.fixture
def google_client(kb: LocalKnowledgeBase) -> Iterator[TestClient]:
    yield from _client(
        kb,
        FIREBASE_PROJECT_ID="govnav-test",
        GOVNAV_OFFICER_EMAILS="Officer@Kuruwita.gov.lk, other@ds.gov.lk",
        GOVNAV_OFFICER_TOKEN="code-123",
    )


def test_config_reports_enabled_methods(google_client: TestClient) -> None:
    assert google_client.get("/v1/officer/config").json() == {"googleSignIn": True, "accessCode": True}


def test_google_officer_on_allow_list(google_client: TestClient) -> None:
    r = google_client.get("/v1/officer/me", headers={"authorization": "Bearer good"})
    assert r.status_code == 200
    assert r.json() == {"name": "W. A. Perera", "email": "officer@kuruwita.gov.lk", "method": "google"}


@pytest.mark.parametrize(
    ("token", "status"),
    [("bogus", 401), ("unverified", 401), ("password-provider", 401), ("not-listed", 403)],
)
def test_google_rejections(google_client: TestClient, token: str, status: int) -> None:
    r = google_client.get("/v1/officer/me", headers={"authorization": f"Bearer {token}"})
    assert r.status_code == status


def test_access_code_is_recorded_as_demo_officer(google_client: TestClient) -> None:
    r = google_client.get("/v1/officer/me", headers={"x-officer-token": "code-123"})
    assert r.status_code == 200
    assert r.json()["name"] == ACCESS_CODE_NAME
    assert r.json()["method"] == "access_code"
    assert google_client.get("/v1/officer/me", headers={"x-officer-token": "wrong"}).status_code == 401
    assert google_client.get("/v1/officer/me").status_code == 401


def test_console_disabled_without_any_method(kb: LocalKnowledgeBase) -> None:
    for client in _client(kb, GOVNAV_OFFICER_TOKEN="", FIREBASE_PROJECT_ID="", GOVNAV_OFFICER_EMAILS=""):
        assert client.get("/v1/officer/config").json() == {"googleSignIn": False, "accessCode": False}
        assert client.get("/v1/officer/me", headers={"x-officer-token": "x"}).status_code == 403


def test_bearer_ignored_when_google_not_configured(kb: LocalKnowledgeBase) -> None:
    for client in _client(
        kb, GOVNAV_OFFICER_TOKEN="code-123", FIREBASE_PROJECT_ID="", GOVNAV_OFFICER_EMAILS=""
    ):
        assert client.get("/v1/officer/me", headers={"authorization": "Bearer good"}).status_code == 401
