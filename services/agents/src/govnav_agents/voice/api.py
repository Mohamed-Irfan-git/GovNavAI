"""HTTP routes for the voice feature.

- ``GET  /v1/voice/capabilities``  best engine per language (offline: the browser's own)
- ``POST /v1/voice/transcribe``    one recorded clip -> text for the ask bar
- ``POST /v1/voice/live-token``    single-use, short-lived Gemini Live token
- ``POST /v1/voice/tts``           read-aloud as ``audio/wav``

Audio is read into memory, passed to Gemini and dropped; it is never stored or logged.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response

from govnav_agents.agents.deps import Deps
from govnav_agents.api.security import RateLimiter, client_key
from govnav_agents.llm.models import MODELS
from govnav_agents.schemas import (
    Lang,
    LiveTokenRequest,
    LiveTokenResponse,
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
    key = deps.settings.gemini_api_key
    if deps.mode != "gemini" or not key:
        return VoiceService(
            mode="offline", live_model=MODELS.live, transcribe_model=MODELS.transcribe, tts_model=MODELS.tts
        )
    return VoiceService(
        mode="gemini",
        live_model=MODELS.live,
        transcribe_model=MODELS.transcribe,
        tts_model=MODELS.tts,
        transcriber=gemini_transcriber(key, MODELS.transcribe),
        token_minter=gemini_token_minter(key),
        synthesizer=gemini_synthesizer(key, MODELS.tts),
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


@router.post("/transcribe", response_model=TranscribeResponse, response_model_by_alias=True)
async def transcribe(
    request: Request,
    audio: Annotated[UploadFile, File(description="One recorded clip: webm, ogg, wav, mp4 or mpeg")],
    language: Annotated[Lang, Form(description="The app's language, used as a hint")] = Lang.SI,
) -> TranscribeResponse:
    """Turn one short clip into text for the citizen to check. The audio is never stored."""
    _limit(request, "voice_clip_limiter")
    svc = _service(request)
    if svc.mode != "gemini" or svc.transcriber is None:
        await audio.close()
        raise _unavailable()
    data = await audio.read(MAX_AUDIO_BYTES + 1)
    content_type = audio.content_type
    await audio.close()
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
