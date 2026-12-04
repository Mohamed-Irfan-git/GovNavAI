"""Schemas sent to Gemini must not carry additionalProperties (Gemini rejects it with 400)."""

from __future__ import annotations

import json

import pytest
from pydantic import BaseModel, ValidationError

from govnav_agents.agents.handoffs import ChecklistTips, OfficeChoice
from govnav_agents.editor.gemini import ProcedureExtraction
from govnav_agents.forms.studio import DetectionResult
from govnav_agents.llm.schema import for_gemini
from govnav_agents.profile.extract import DocumentExtraction
from govnav_agents.schemas import FormDraft, InfoAnswer, RouteDecision
from govnav_agents.voice.gemini import ClipTranscript

OUTPUT_MODELS: list[type[BaseModel]] = [
    RouteDecision,
    InfoAnswer,
    ChecklistTips,
    OfficeChoice,
    FormDraft,
    ProcedureExtraction,
    DetectionResult,
    DocumentExtraction,
    ClipTranscript,
]


@pytest.mark.parametrize("model", OUTPUT_MODELS, ids=lambda m: m.__name__)
def test_gemini_schema_has_no_additional_properties(model: type[BaseModel]) -> None:
    lenient = for_gemini(model)
    schema = json.dumps(lenient.model_json_schema(by_alias=True))
    assert "additionalProperties" not in schema
    assert lenient.model_json_schema(by_alias=True).get("properties", {}).keys() == (
        model.model_json_schema(by_alias=True).get("properties", {}).keys()
    )
    assert for_gemini(model) is lenient  # cached


def test_strict_models_still_reject_unknown_fields() -> None:
    ok = {
        "intent": "procedure_info",
        "procedureId": "income-certificate",
        "language": "si",
        "inputVariety": "singlish",
        "confidence": 0.9,
        "reason": "x",
    }
    RouteDecision.model_validate(ok)
    with pytest.raises(ValidationError):
        RouteDecision.model_validate({**ok, "invented": 1})
    assert (
        for_gemini(RouteDecision).model_validate({**ok, "invented": 1}).procedure_id == "income-certificate"
    )


def test_gemini_agents_have_a_time_limit_and_one_retry() -> None:
    import dataclasses

    from google.adk.models.google_llm import Gemini

    from govnav_agents.agents.deps import build_deps
    from govnav_agents.agents.service import AskService
    from govnav_agents.settings import Settings

    deps = build_deps(Settings(GOVNAV_LLM_MODE="offline", GOVNAV_GEMINI_TIMEOUT_S=7))
    root = AskService(dataclasses.replace(deps, mode="gemini")).root
    for agent in (root.router_agent, root.info_agent):
        assert isinstance(agent.model, Gemini)
        assert agent.model.retry_options is not None and agent.model.retry_options.attempts == 2
        cfg = agent.generate_content_config
        assert cfg is not None and cfg.http_options is not None and cfg.http_options.timeout == 7000
