"""Model Armor: screen what citizens type before it reaches Gemini (D-036).

Google Cloud Model Armor checks a citizen's message against a project template: prompt
injection and jailbreak attempts, malicious links, and hate, harassment, sexual or dangerous
content. A flagged message gets the same polite decline as an unanswerable one (with the
1919 hotline) and never reaches the agents. Sensitive-data filters are off on purpose:
citizens legitimately type their NIC number and address.

The screen fails open. If Model Armor is slow or unreachable the message goes on, because
the agents are already grounded (router gate, grounding guard, verified templates) and a
citizen must not lose the service to a safety outage. Every outcome is in the trace.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Protocol

import httpx

if TYPE_CHECKING:
    from govnav_agents.settings import Settings

log = logging.getLogger(__name__)

SCOPES = ["https://www.googleapis.com/auth/cloud-platform"]


@dataclass(frozen=True, slots=True)
class ShieldResult:
    flagged: bool
    matched: list[str] = field(default_factory=list)
    ms: int = 0
    error: str | None = None

    @property
    def detail(self) -> str:
        if self.error:
            return f"not checked ({self.error}); passed on"
        return f"flagged: {', '.join(self.matched)}" if self.flagged else "clean"


class PromptShield(Protocol):
    async def check(self, text: str) -> ShieldResult: ...


def matched_filters(result: dict[str, Any]) -> list[str]:
    """Names of the filters that matched in a ``sanitizationResult``."""
    names: list[str] = []
    for name, wrapper in (result.get("filterResults") or {}).items():
        for inner in (wrapper or {}).values():
            if not isinstance(inner, dict) or inner.get("matchState") != "MATCH_FOUND":
                continue
            types = inner.get("raiFilterTypeResults") or {}
            hits = [
                t for t, r in types.items() if isinstance(r, dict) and r.get("matchState") == "MATCH_FOUND"
            ]
            names.extend(hits or [name])
    return names


class ModelArmorShield:
    """Calls ``templates/<id>:sanitizeUserPrompt`` as the service account."""

    def __init__(self, template: str, location: str, project: str | None, timeout_s: float = 3.0) -> None:
        name = (
            template
            if template.startswith("projects/")
            else f"projects/{project}/locations/{location}/templates/{template}"
        )
        self.url = f"https://modelarmor.{location}.rep.googleapis.com/v1/{name}:sanitizeUserPrompt"
        self.timeout_s = timeout_s
        self._creds: Any = None
        self._lock = asyncio.Lock()

    async def _token(self) -> str:
        import google.auth
        from google.auth.transport.requests import Request

        async with self._lock:
            if self._creds is None:
                self._creds, _ = await asyncio.to_thread(google.auth.default, scopes=SCOPES)
            if not self._creds.valid:
                await asyncio.to_thread(self._creds.refresh, Request())
            return str(self._creds.token)

    async def check(self, text: str) -> ShieldResult:
        t0 = time.perf_counter()
        try:
            token = await self._token()
            async with httpx.AsyncClient(timeout=self.timeout_s) as client:
                r = await client.post(
                    self.url,
                    headers={"Authorization": f"Bearer {token}"},
                    json={"userPromptData": {"text": text}},
                )
            r.raise_for_status()
            result = r.json().get("sanitizationResult") or {}
        except Exception as exc:  # timeout, auth or API trouble: fail open (see module doc)
            log.warning("Model Armor unavailable (%s); message passed on unscreened", type(exc).__name__)
            return ShieldResult(False, ms=int((time.perf_counter() - t0) * 1000), error=type(exc).__name__)
        ms = int((time.perf_counter() - t0) * 1000)
        flagged = result.get("filterMatchState") == "MATCH_FOUND"
        return ShieldResult(flagged, matched_filters(result) if flagged else [], ms)


def prompt_shield(settings: Settings) -> PromptShield | None:
    """The configured Model Armor screen, or None when no template is set."""
    if not settings.model_armor_template:
        return None
    log.info("Model Armor screens citizen messages (template %s)", settings.model_armor_template)
    return ModelArmorShield(
        settings.model_armor_template, settings.model_armor_location, settings.google_cloud_project
    )
