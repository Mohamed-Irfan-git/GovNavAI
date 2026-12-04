"""HTTP routes for the voice feature.

- ``GET  /v1/voice/capabilities``  best engine per language (offline: the browser's own)
- ``POST /v1/voice/transcribe``    one recorded clip -> text for the ask bar
- ``POST /v1/voice/live-token``    single-use, short-lived Gemini Live token
- ``POST /v1/voice/tts``           read-aloud as ``audio/wav``

Audio is read into memory, passed to Gemini and dropped; it is never stored or logged.
The clip upload is read with a hard cap and parsed in memory, so it never touches disk
(Starlette's default form parser spools file parts over 1 MB to a temp file).
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from govnav_agents.agents.deps import Deps
from govnav_agents.api.security import RateLimiter, client_key
from govnav_agents.llm.models import MODELS
from govnav_agents.schemas import (
    Lang,
    LiveTokenRequest,
    LiveTokenResponse,
    StrictModel,
    TranscribeResponse,
    TtsRequest,
    VoiceCapabilities,
)
from govnav_agents.voice.audio import MAX_AUDIO_BYTES, InvalidAudioError
from govnav_agents.voice.gemini import gemini_synthesizer, gemini_token_minter, gemini_transcriber
from govnav_agents.voice.service import (
    TtsUnsupportedLanguageError,
    VoiceService,
    VoiceUnavailableError,
    VoiceUpstreamError,
)

router = APIRouter(prefix="/v1/voice", tags=["voice"])


def build_service(deps: Deps) -> VoiceService:
    access = deps.gemini
    if deps.mode != "gemini" or not access.available:
        return VoiceService(
            mode="offline", live_model=MODELS.live, transcribe_model=MODELS.transcribe, tts_model=MODELS.tts
        )
    key = access.api_key
    return VoiceService(
        mode="gemini",
        live_model=MODELS.live,
        transcribe_model=MODELS.transcribe,
        tts_model=MODELS.tts,
        transcriber=gemini_transcriber(access, MODELS.transcribe),
        # Live streaming needs an API key (no Vertex AI tokens); without one, clips are transcribed.
        token_minter=gemini_token_minter(key) if key else None,
        synthesizer=gemini_synthesizer(access, MODELS.tts),
    )


def setup(state: Any, deps: Deps) -> None:
    """Called once at start-up to attach this feature's services to ``app.state``."""
    state.voice = build_service(deps)
    state.voice_clip_limiter = RateLimiter(rate_per_min=10, burst=4)
    state.voice_token_limiter = RateLimiter(rate_per_min=8, burst=3)
    state.voice_tts_limiter = RateLimiter(rate_per_min=20, burst=6)


def _service(request: Request) -> VoiceService:
    svc: VoiceService = request.app.state.voice
    return svc


def _limit(request: Request, name: str) -> None:
    limiter: RateLimiter = getattr(request.app.state, name)
    if not limiter.allow(client_key(request)):
        raise HTTPException(status_code=429, detail="too many requests, please wait a moment")


def _unavailable() -> HTTPException:
    return HTTPException(status_code=503, detail="voice_unavailable")


def _upstream() -> HTTPException:
    return HTTPException(status_code=502, detail="voice_failed")


@router.get("/capabilities", response_model=VoiceCapabilities, response_model_by_alias=True)
async def capabilities(request: Request) -> VoiceCapabilities:
    return _service(request).capabilities()


MAX_CLIP_FORM_BYTES = MAX_AUDIO_BYTES + 64 * 1024
"""The whole multipart body: one clip plus the language field and multipart framing."""


class _InMemoryMultiPartParser(MultiPartParser):
    # A capped body always fits, so a file part never rolls over to a temp file on disk.
    spool_max_size = MAX_CLIP_FORM_BYTES + 1


def _too_large() -> HTTPException:
    return HTTPException(status_code=413, detail="audio_too_large")


async def read_capped_body(request: Request, cap: int = MAX_CLIP_FORM_BYTES) -> bytes:
    """Read the request body into memory, refusing it as soon as it passes ``cap``.

    Checks Content-Length first, then counts the bytes actually received, so a chunked
    body without a Content-Length cannot get past the limit either."""
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > cap:
        raise _too_large()
    buf = bytearray()
    async for chunk in request.stream():
        buf.extend(chunk)
        if len(buf) > cap:
            raise _too_large()
    return bytes(buf)


class TranscribeForm(StrictModel):
    language: Lang = Lang.SI


async def read_clip_form(request: Request) -> tuple[bytes, str | None, Lang]:
    """Parse the ``audio`` file and ``language`` field of a clip upload, in memory only."""
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        raise HTTPException(status_code=415, detail="multipart_required")
    body = await read_capped_body(request)

    async def stream() -> AsyncGenerator[bytes, None]:
        yield body

    parser = _InMemoryMultiPartParser(request.headers, stream(), max_files=1, max_fields=2)
    try:
        form = await parser.parse()
    except MultiPartException:
        raise HTTPException(status_code=400, detail="bad_form") from None
    try:
        audio = form.get("audio")
        if not isinstance(audio, UploadFile):
            raise HTTPException(status_code=422, detail="audio_required")
        raw_language = form.get("language", Lang.SI.value)
        try:
            language = TranscribeForm.model_validate({"language": raw_language}).language
        except ValidationError:
            raise HTTPException(status_code=422, detail="bad_language") from None
        data = await audio.read(MAX_AUDIO_BYTES + 1)
        return data, audio.content_type, language
    finally:
        await form.close()


_CLIP_FORM_DOC: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["audio"],
                    "properties": {
                        "audio": {
                            "type": "string",
                            "format": "binary",
                            "description": "One recorded clip: webm, ogg, wav, mp4 or mpeg (at most 4 MB)",
                        },
                        "language": {
                            "type": "string",
                            "enum": [lang.value for lang in Lang],
                            "default": Lang.SI.value,
                            "description": "The app's language, used as a hint",
                        },
                    },
                }
            }
        },
    }
}


@router.post(
    "/transcribe",
    response_model=TranscribeResponse,
    response_model_by_alias=True,
    openapi_extra=_CLIP_FORM_DOC,
)
async def transcribe(request: Request) -> TranscribeResponse:
    """Turn one short clip into text for the citizen to check. The audio is never stored."""
    _limit(request, "voice_clip_limiter")
    svc = _service(request)
    if svc.mode != "gemini" or svc.transcriber is None:
        raise _unavailable()
    data, content_type, language = await read_clip_form(request)
    try:
        return await svc.transcribe(data, content_type, language)
    except InvalidAudioError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from None
    except VoiceUnavailableError:
        raise _unavailable() from None
    except VoiceUpstreamError:
        raise _upstream() from None
    finally:
        del data


@router.post("/live-token", response_model=LiveTokenResponse, response_model_by_alias=True)
async def live_token(body: LiveTokenRequest, request: Request) -> LiveTokenResponse:
    """A single-use token, locked to the Live model in transcription-only mode."""
    _limit(request, "voice_token_limiter")
    try:
        return await _service(request).live_token(body.language)
    except VoiceUnavailableError:
        raise _unavailable() from None
    except VoiceUpstreamError:
        raise _upstream() from None


@router.post(
    "/tts",
    response_class=Response,
    responses={200: {"content": {"audio/wav": {}}, "description": "Mono 16-bit PCM WAV"}},
)
async def tts(body: TtsRequest, request: Request) -> Response:
    """Read an answer aloud. Repeated answers come from an in-memory cache (no Gemini call)."""
    svc = _service(request)
    if not svc.is_cached(body.text, body.language):
        _limit(request, "voice_tts_limiter")
    try:
        wav = await svc.tts(body.text, body.language)
    except VoiceUnavailableError:
        raise _unavailable() from None
    except TtsUnsupportedLanguageError:
        raise HTTPException(status_code=422, detail="tts_unsupported_language") from None
    except VoiceUpstreamError:
        raise _upstream() from None
    return Response(content=wav, media_type="audio/wav")
