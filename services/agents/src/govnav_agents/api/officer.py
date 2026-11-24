"""Officer sign-in for the console (Counter view, Form Studio, Procedure editor, Insights).

Two ways in, checked in this order:

1. **Google sign-in (production).** The web app signs the officer in with Firebase
   Authentication (Google provider) and sends the Firebase ID token as
   ``Authorization: Bearer <token>``. We verify the signature against Google's
   published certificates, the audience/issuer for ``FIREBASE_PROJECT_ID``, that the
   e-mail is verified and the provider is Google, and that the e-mail is on the
   ``GOVNAV_OFFICER_EMAILS`` allow-list.
2. **Access code (dev / demo fallback).** ``X-Officer-Token`` must equal
   ``GOVNAV_OFFICER_TOKEN`` (constant-time). The officer is recorded as
   "Demo officer (access code)" so approvals never pretend to be a named person.

If neither is configured the console is disabled (403).
"""

from __future__ import annotations

import hmac
import json
import logging
import re
import threading
import time
from collections.abc import Callable
from typing import Annotated, Any

import requests
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from google.auth import exceptions as google_auth_exceptions
from google.auth import jwt as google_jwt

from govnav_agents.schemas import OfficerAuthMethod, OfficerConfig, OfficerProfile
from govnav_agents.settings import Settings

log = logging.getLogger(__name__)
router = APIRouter()

ACCESS_CODE_NAME = "Demo officer (access code)"
_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
_MAX_AGE = re.compile(r"max-age=(\d+)")

# A verifier turns a bearer token into verified claims, or raises ValueError.
Verifier = Callable[[str], dict[str, Any]]


class _CertCache:
    """Google's Firebase signing certificates, cached for the Cache-Control max-age."""

    def __init__(self) -> None:
        self._certs: dict[str, str] = {}
        self._expires = 0.0
        self._lock = threading.Lock()

    def get(self) -> dict[str, str]:
        with self._lock:
            if self._certs and time.monotonic() < self._expires:
                return self._certs
            resp = requests.get(_CERTS_URL, timeout=5)
            resp.raise_for_status()
            match = _MAX_AGE.search(resp.headers.get("cache-control", ""))
            self._certs = json.loads(resp.text)
            self._expires = time.monotonic() + (int(match.group(1)) if match else 3600)
            return self._certs


_CERTS = _CertCache()


def firebase_verifier(project_id: str) -> Verifier:
    """Verify a Firebase Authentication ID token for ``project_id``."""

    def verify(token: str) -> dict[str, Any]:
        try:
            claims: dict[str, Any] = google_jwt.decode(  # type: ignore[no-untyped-call]
                token, certs=_CERTS.get(), audience=project_id, clock_skew_in_seconds=30
            )
        except (google_auth_exceptions.GoogleAuthError, ValueError) as exc:
            raise ValueError("invalid token") from exc
        except requests.RequestException as exc:
            raise ValueError("certificates unavailable") from exc
        if claims.get("iss") != f"https://securetoken.google.com/{project_id}":
            raise ValueError("wrong issuer")
        return claims

    return verify


def officer_config(settings: Settings) -> OfficerConfig:
    return OfficerConfig(
        google_sign_in=bool(settings.firebase_project_id and settings.officer_email_set),
        access_code=bool(settings.officer_token),
    )


def _from_google(claims: dict[str, Any], settings: Settings) -> OfficerProfile:
    email = str(claims.get("email") or "").lower()
    provider = (claims.get("firebase") or {}).get("sign_in_provider")
    if not email or claims.get("email_verified") is not True or provider != "google.com":
        raise HTTPException(status_code=401, detail="officer sign-in required")
    if email not in settings.officer_email_set:
        log.warning("officer sign-in refused: account is not on the allow-list")
        raise HTTPException(status_code=403, detail="this Google account is not an approved officer")
    name = str(claims.get("name") or email).strip()[:120]
    return OfficerProfile(name=name, email=email, method=OfficerAuthMethod.GOOGLE)


def require_officer(
    request: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_officer_token: Annotated[str | None, Header()] = None,
) -> OfficerProfile:
    """FastAPI dependency: the signed-in officer, or 401/403."""
    settings: Settings = request.app.state.deps.settings
    config = officer_config(settings)
    if not (config.google_sign_in or config.access_code):
        raise HTTPException(status_code=403, detail="officer console is not enabled")

    if authorization and authorization.lower().startswith("bearer ") and config.google_sign_in:
        verifier: Verifier | None = getattr(request.app.state, "officer_verifier", None)
        if verifier is None:
            assert settings.firebase_project_id
            verifier = firebase_verifier(settings.firebase_project_id)
            request.app.state.officer_verifier = verifier
        try:
            claims = verifier(authorization[7:].strip())
        except ValueError:
            raise HTTPException(status_code=401, detail="officer sign-in required") from None
        return _from_google(claims, settings)

    if (
        x_officer_token
        and settings.officer_token
        and hmac.compare_digest(x_officer_token.encode(), settings.officer_token.encode())
    ):
        return OfficerProfile(name=ACCESS_CODE_NAME, email=None, method=OfficerAuthMethod.ACCESS_CODE)

    raise HTTPException(status_code=401, detail="officer sign-in required")


OfficerDep = Annotated[OfficerProfile, Depends(require_officer)]


@router.get("/v1/officer/config", response_model=OfficerConfig, response_model_by_alias=True)
async def get_officer_config(request: Request) -> OfficerConfig:
    """Public: tells the console which sign-in methods to offer."""
    return officer_config(request.app.state.deps.settings)


@router.get("/v1/officer/me", response_model=OfficerProfile, response_model_by_alias=True)
async def me(officer: OfficerDep) -> OfficerProfile:
    return officer
