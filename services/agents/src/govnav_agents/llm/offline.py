"""A deterministic ADK model so the real agent tree runs without a Gemini key.

``OfflineLlm`` is a :class:`google.adk.models.BaseLlm`. Each agent gets an instance
with a *handler* that turns the request (system instruction + conversation) into
the JSON its ``output_schema`` expects. The routing handler trusts retrieval rank
and keyword cues; the info handler writes the record template. Offline mode is
therefore always grounded. It is the floor the Gemini path is measured against in
``evals/REPORT.md``.

Agents with tools get a *tool handler* instead. It sees the tool results so far
and either asks for one more tool call (:class:`ToolCall`) or returns the final
structured answer. That answer goes back the way Gemini sends it when an agent has
both tools and an ``output_schema``: as a call to ADK's ``set_model_response``
tool. So offline mode runs ADK's real function-calling loop, not a shortcut.
"""

from __future__ import annotations

import json
import re
from collections.abc import AsyncGenerator, Callable
from dataclasses import dataclass, field
from typing import Any, ClassVar

from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.genai import types
from pydantic import ConfigDict, Field, model_validator

Handler = Callable[[str, str], dict[str, Any]]
"""(system_instruction, last_user_text) -> JSON-serialisable output."""

SET_MODEL_RESPONSE = "set_model_response"
"""ADK's internal tool for the final answer when an agent has tools + output_schema."""

# Offline calls cost no tokens; saying so keeps ADK's telemetry from warning on every call.
_NO_TOKENS = types.GenerateContentResponseUsageMetadata(
    prompt_token_count=0, candidates_token_count=0, total_token_count=0
)

PAYLOAD_RE = re.compile(r"<payload>\s*(\{.*?\})\s*</payload>", re.S)


@dataclass(frozen=True, slots=True)
class ToolCall:
    """A tool handler's request for one function call."""

    name: str
    args: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class ToolResult:
    name: str
    response: dict[str, Any]


@dataclass(frozen=True, slots=True)
class OfflineTurn:
    """What a tool handler sees on each model call of the tool loop."""

    system: str
    user: str
    tools: frozenset[str]
    results: tuple[ToolResult, ...]
    """Function responses already in this request, oldest first."""

    def last(self, name: str) -> dict[str, Any] | None:
        for r in reversed(self.results):
            if r.name == name:
                return r.response
        return None


ToolHandler = Callable[[OfflineTurn], "ToolCall | dict[str, Any]"]
"""Returns the next tool call, or the final structured answer (a dict)."""


def extract_payload(instruction: str) -> dict[str, Any]:
    """Read the JSON block that prompt builders embed between <payload> tags."""
    m = PAYLOAD_RE.search(instruction)
    if not m:
        return {}
    data: dict[str, Any] = json.loads(m.group(1))
    return data


def _text_of(content: types.Content | None) -> str:
    if not content or not content.parts:
        return ""
    return "".join(p.text or "" for p in content.parts)


def _tool_results(contents: list[types.Content]) -> tuple[ToolResult, ...]:
    out: list[ToolResult] = []
    for content in contents:
        for part in content.parts or []:
            fr = part.function_response
            if fr is not None and fr.name:
                out.append(ToolResult(name=fr.name, response=dict(fr.response or {})))
    return tuple(out)


class OfflineLlm(BaseLlm):
    """Deterministic stand-in for Gemini, driven by a per-agent handler."""

    model_config: ClassVar[ConfigDict] = ConfigDict(arbitrary_types_allowed=True)
    model: str = "offline-deterministic"
    handler: Handler | None = Field(default=None, exclude=True)
    tool_handler: ToolHandler | None = Field(default=None, exclude=True)

    @model_validator(mode="after")
    def _one_handler(self) -> OfflineLlm:
        if (self.handler is None) == (self.tool_handler is None):
            raise ValueError("OfflineLlm needs exactly one of handler or tool_handler")
        return self

    @classmethod
    def supported_models(cls) -> list[str]:
        return [r"offline-.*"]

    async def generate_content_async(
        self, llm_request: LlmRequest, stream: bool = False
    ) -> AsyncGenerator[LlmResponse, None]:
        system = llm_request.config.system_instruction if llm_request.config else None
        system_text = _text_of(system) if isinstance(system, types.Content) else str(system or "")
        user_text = ""
        for content in reversed(llm_request.contents):
            if content.role == "user" and _text_of(content).strip():
                user_text = _text_of(content)
                break

        if self.tool_handler is not None:
            tools = frozenset(llm_request.tools_dict)
            turn = OfflineTurn(
                system=system_text,
                user=user_text,
                tools=tools,
                results=_tool_results(llm_request.contents),
            )
            step = self.tool_handler(turn)
            if isinstance(step, ToolCall):
                yield self._call(step)
                return
            if SET_MODEL_RESPONSE in tools:
                yield self._call(ToolCall(SET_MODEL_RESPONSE, step))
                return
            output: dict[str, Any] = step
        else:
            assert self.handler is not None
            output = self.handler(system_text, user_text)
        yield LlmResponse(
            content=types.Content(
                role="model", parts=[types.Part(text=json.dumps(output, ensure_ascii=False))]
            ),
            usage_metadata=_NO_TOKENS,
            turn_complete=True,
        )

    @staticmethod
    def _call(call: ToolCall) -> LlmResponse:
        return LlmResponse(
            content=types.Content(
                role="model",
                parts=[types.Part(function_call=types.FunctionCall(name=call.name, args=call.args))],
            ),
            usage_metadata=_NO_TOKENS,
            turn_complete=True,
        )
