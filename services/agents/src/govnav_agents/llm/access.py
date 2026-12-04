"""How the service reaches Gemini: Vertex AI on the project, or a Gemini API key (D-034).

On Cloud Run the service account calls **Vertex AI**, billed to the project (and its
credits) with no key in the service, and without the Gemini API free tier's limits. Locally,
or wherever no project is configured, the Google AI Studio API key is used. Gemini Live
ephemeral tokens exist only on the API-key path, so voice streaming keeps the key when
there is one.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from google import genai
from google.genai import types


@dataclass(frozen=True, slots=True)
class GeminiAccess:
    api_key: str | None = None
    vertex_project: str | None = None
    vertex_location: str = "global"

    @property
    def vertex(self) -> bool:
        return bool(self.vertex_project)

    @property
    def available(self) -> bool:
        return self.vertex or bool(self.api_key)

    @property
    def label(self) -> str:
        return "vertex" if self.vertex else "api-key" if self.api_key else "none"

    def client(self, http_options: types.HttpOptions | None = None) -> genai.Client:
        if self.vertex:
            return genai.Client(
                vertexai=True,
                project=self.vertex_project,
                location=self.vertex_location,
                http_options=http_options,
            )
        return self.key_client(http_options)

    def key_client(self, http_options: types.HttpOptions | None = None) -> genai.Client:
        """The Gemini API (AI Studio) client, even when Vertex AI serves everything else."""
        if not self.api_key:
            raise RuntimeError("no Gemini API key configured")
        # vertexai=False: the process environment may say GOOGLE_GENAI_USE_VERTEXAI for ADK.
        return genai.Client(vertexai=False, api_key=self.api_key, http_options=http_options)

    def export_for_adk(self) -> None:
        """ADK builds its own client from the environment: point it at the same backend."""
        if self.vertex:
            os.environ["GOOGLE_GENAI_USE_VERTEXAI"] = "TRUE"
            os.environ["GOOGLE_CLOUD_PROJECT"] = self.vertex_project or ""
            os.environ["GOOGLE_CLOUD_LOCATION"] = self.vertex_location
        elif self.api_key and not os.environ.get("GOOGLE_API_KEY"):
            # Settings may have read the key from .env, which ADK does not see.
            os.environ.setdefault("GEMINI_API_KEY", self.api_key)


def gemini_client(access: GeminiAccess | str, http_options: types.HttpOptions | None = None) -> genai.Client:
    """A client for ``access``; a plain string is an API key (tests, scripts)."""
    if isinstance(access, str):
        access = GeminiAccess(api_key=access)
    return access.client(http_options)
