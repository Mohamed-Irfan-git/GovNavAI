"""Optional Google Places (New) enrichment for an office's detail page.

The curated office record stays authoritative: Places data is shown beside it,
labelled as Google's, and only when ``GOOGLE_MAPS_API_KEY`` is set and the office has
a ``placeId``. Every failure (no key, timeout, quota, bad response) silently omits it.

Results are cached in memory for six hours per (place, language); failures are cached
for a few minutes so a Places outage does not slow every detail page.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
import threading
import time
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, Field

log = logging.getLogger(__name__)

PLACES_URL = "https://places.googleapis.com/v1/places/{place_id}"
FIELD_MASK = ",".join(
    (
        "googleMapsUri",
        "rating",
        "userRatingCount",
        "currentOpeningHours.openNow",
        "regularOpeningHours.weekdayDescriptions",
    )
)
TIMEOUT_S = 4.0
CACHE_TTL_S = 6 * 3600.0
FAILURE_TTL_S = 300.0
_PLACE_ID = re.compile(r"^[A-Za-z0-9_-]{10,300}$")

# (place_id, language, api_key) -> raw Places JSON. Raises on any failure.
Fetcher = Callable[[str, str, str], Awaitable[dict[str, Any]]]


class PlacesInfo(BaseModel):
    """Google's view of the office (shown as "Google data", never as the verified record)."""

    model_config = ConfigDict(populate_by_name=True)

    google_maps_uri: str | None = Field(default=None, alias="googleMapsUri")
    rating: float | None = Field(default=None, ge=0, le=5)
    user_rating_count: int | None = Field(default=None, alias="userRatingCount", ge=0)
    open_now: bool | None = Field(default=None, alias="openNow")
    weekday_descriptions: list[str] = Field(default_factory=list, alias="weekdayDescriptions")
    fetched_at: dt.datetime = Field(alias="fetchedAt")


async def httpx_fetcher(place_id: str, language: str, api_key: str) -> dict[str, Any]:
    """GET one place from Places API (New) with a field mask (billed per field group)."""
    async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
        resp = await client.get(
            PLACES_URL.format(place_id=place_id),
            params={"languageCode": language},
            headers={"X-Goog-Api-Key": api_key, "X-Goog-FieldMask": FIELD_MASK},
        )
        resp.raise_for_status()
        data: dict[str, Any] = resp.json()
        return data


def parse_place(raw: dict[str, Any], fetched_at: dt.datetime) -> PlacesInfo:
    current = raw.get("currentOpeningHours") or {}
    regular = raw.get("regularOpeningHours") or {}
    uri = raw.get("googleMapsUri")
    descriptions = regular.get("weekdayDescriptions") or []
    return PlacesInfo(
        google_maps_uri=uri if isinstance(uri, str) and uri.startswith("https://") else None,
        rating=raw.get("rating"),
        user_rating_count=raw.get("userRatingCount"),
        open_now=current.get("openNow"),
        weekday_descriptions=[str(d)[:120] for d in descriptions if isinstance(d, str)][:7],
        fetched_at=fetched_at,
    )


class PlacesClient:
    def __init__(
        self,
        api_key: str | None,
        fetcher: Fetcher = httpx_fetcher,
        *,
        ttl_s: float = CACHE_TTL_S,
        failure_ttl_s: float = FAILURE_TTL_S,
        monotonic: Callable[[], float] = time.monotonic,
        now: Callable[[], dt.datetime] = lambda: dt.datetime.now(dt.UTC),
    ) -> None:
        self.api_key = api_key
        self.fetcher = fetcher
        self.ttl_s = ttl_s
        self.failure_ttl_s = failure_ttl_s
        self.monotonic = monotonic
        self.now = now
        self._cache: dict[tuple[str, str], tuple[float, PlacesInfo | None]] = {}
        self._lock = threading.Lock()

    @property
    def enabled(self) -> bool:
        return bool(self.api_key)

    async def get(self, place_id: str | None, language: str = "en") -> PlacesInfo | None:
        if not (self.api_key and place_id and _PLACE_ID.match(place_id)):
            return None
        key = (place_id, language)
        with self._lock:
            hit = self._cache.get(key)
            if hit and self.monotonic() < hit[0]:
                return hit[1]
        info: PlacesInfo | None
        try:
            raw = await self.fetcher(place_id, language, self.api_key)
            info = parse_place(raw, self.now().replace(microsecond=0))
            expires = self.monotonic() + self.ttl_s
        except Exception as exc:  # any failure simply omits Google's data
            log.warning("places lookup failed (%s); showing the curated record only", type(exc).__name__)
            info = None
            expires = self.monotonic() + self.failure_ttl_s
        with self._lock:
            self._cache[key] = (expires, info)
        return info
