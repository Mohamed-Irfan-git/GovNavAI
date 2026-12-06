"""Runtime settings (environment / .env). Model IDs live in :mod:`govnav_agents.llm.models`."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from govnav_agents.llm.access import GeminiAccess
from govnav_agents.paths import REPO_ROOT


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", ".env"), env_file_encoding="utf-8", extra="ignore"
    )

    gemini_api_key: str | None = Field(default=None, alias="GEMINI_API_KEY")
    llm_mode: Literal["auto", "gemini", "offline"] = Field(default="auto", alias="GOVNAV_LLM_MODE")
    kb_backend: Literal["local", "firestore"] = Field(default="local", alias="GOVNAV_KB_BACKEND")
    retrieval_threshold: float = Field(default=0.45, ge=0, le=1, alias="GOVNAV_RETRIEVAL_THRESHOLD")
    cors_origins: str = Field(default="http://localhost:3000", alias="GOVNAV_CORS_ORIGINS")
    google_cloud_project: str | None = Field(default=None, alias="GOOGLE_CLOUD_PROJECT")
    google_cloud_location: str = Field(default="asia-south1", alias="GOOGLE_CLOUD_LOCATION")
    officer_emails: str = Field(default="", alias="GOVNAV_OFFICER_EMAILS")
    officer_token: str | None = Field(default=None, alias="GOVNAV_OFFICER_TOKEN")
    firebase_project_id: str | None = Field(default=None, alias="FIREBASE_PROJECT_ID")
    google_maps_api_key: str | None = Field(default=None, alias="GOOGLE_MAPS_API_KEY")
    port: int = Field(default=8080, alias="PORT")
    gemini_timeout_s: float = Field(default=12.0, gt=0, alias="GOVNAV_GEMINI_TIMEOUT_S")
    """Per-call limit for agent model calls; on timeout the deterministic fallbacks answer."""
    gemini_vertex: bool = Field(default=False, alias="GOVNAV_GEMINI_VERTEX")
    """Reach Gemini through Vertex AI on GOOGLE_CLOUD_PROJECT (service account or ADC) (D-034)."""
    vertex_location: str = Field(default="global", alias="GOVNAV_VERTEX_LOCATION")
    vertex_embedding_location: str | None = Field(default=None, alias="GOVNAV_VERTEX_EMBEDDING_LOCATION")
    model_armor_template: str | None = Field(default=None, alias="GOVNAV_MODEL_ARMOR_TEMPLATE")
    """Model Armor template id (or full name) that screens citizen messages; unset = off (D-036)."""
    model_armor_location: str = Field(default="asia-south1", alias="GOVNAV_MODEL_ARMOR_LOCATION")
    embeddings: Literal["gemini", "background", "ngram"] = Field(default="gemini", alias="GOVNAV_EMBEDDINGS")
    """Search index embeddings. "background" serves with the built-in n-gram index at once and
    swaps in the Gemini index when it is built: for the Gemini API free tier, whose embedding
    limit makes indexing take minutes. "ngram" never calls Gemini for embeddings."""
    runtime_backend: Literal["local", "firestore"] = Field(default="local", alias="GOVNAV_RUNTIME_BACKEND")
    """Queue status, drafts and insights events: files under RUNTIME_DIR, or Firestore (D-035)."""

    @property
    def gemini_access(self) -> GeminiAccess:
        project = self.google_cloud_project if self.gemini_vertex else None
        return GeminiAccess(
            api_key=self.gemini_api_key,
            vertex_project=project,
            vertex_location=self.vertex_location,
            embedding_location=self.vertex_embedding_location,
        )

    @property
    def effective_llm_mode(self) -> Literal["gemini", "offline"]:
        if self.llm_mode == "auto":
            return "gemini" if self.gemini_access.available else "offline"
        return self.llm_mode

    @property
    def officer_email_set(self) -> frozenset[str]:
        return frozenset(e.strip().lower() for e in self.officer_emails.split(",") if e.strip())

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
