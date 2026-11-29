"""Voice service: per-language engine choice, clip transcription, Live tokens and read-aloud.

Gemini decides what was said; deterministic code checks it (script-based language
cross-check, length caps). Audio is processed in memory and never stored or logged.
Read-aloud audio of answers is cached in memory only, keyed by a hash of the text.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import logging
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from pydantic import ValidationError

from govnav_agents.schemas import (
    InputVariety,
    Lang,
    LiveTokenResponse,
    TranscribeResponse,
    VoiceCapabilities,
    VoiceEngine,
)
from govnav_agents.sl.language import detect_language
from govnav_agents.voice.audio import (
    MAX_AUDIO_SECONDS,
    InvalidAudioError,
    ensure_wav,
    sniff_audio,
    wav_duration_seconds,
)
from govnav_agents.voice.gemini import (
    LIVE_API_VERSION,
    Synthesizer,
    TokenMinter,
    Transcriber,
    live_token_plan,
)

log = logging.getLogger(__name__)

# What each Google engine supports, from the docs checked on 2026-11-28 (see DECISIONS):
# - Gemini Live API native-audio models list Sinhala (si), Tamil (ta) and English.
# - Gemini audio understanding transcribes all three.
# - Gemini TTS lists Sinhala, Tamil and English. Cloud Text-to-Speech has ta-IN and en
#   voices but no si-LK voice, so Gemini TTS is the one engine that covers all three.
LIVE_STT_LANGUAGES = frozenset({Lang.SI, Lang.TA, Lang.EN})
CLIP_STT_LANGUAGES = frozenset({Lang.SI, Lang.TA, Lang.EN})
GEMINI_TTS_LANGUAGES = frozenset({Lang.SI, Lang.TA, Lang.EN})

MAX_CLIP_SECONDS = 30
"""What the browser records at most; the server accepts up to ``MAX_AUDIO_SECONDS``."""

MAX_TRANSCRIPT_CHARS = 1000


class VoiceUnavailableError(RuntimeError):
    """No Gemini key (offline mode) or the engine for this request is not configured."""


class VoiceUpstreamError(RuntimeError):
    """Gemini failed or returned something that did not validate."""


class TtsUnsupportedLanguageError(ValueError):
    pass


class TtsCache:
    """A small in-memory LRU of WAV bytes keyed by sha256(language + text).

    Answers repeat (the same procedure in the same language), so most read-aloud
    requests are hits. Bounded by entry count and by total bytes.
    """

    def __init__(self, max_entries: int = 64, max_bytes: int = 48 * 1024 * 1024) -> None:
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self._items: OrderedDict[str, bytes] = OrderedDict()
        self._bytes = 0
        self.hits = 0
        self.misses = 0

    @staticmethod
    def key(language: Lang, text: str) -> str:
        return hashlib.sha256(f"{language.value}\x00{text}".encode()).hexdigest()

    def get(self, key: str) -> bytes | None:
        wav = self._items.get(key)
        if wav is None:
            self.misses += 1
            return None
        self._items.move_to_end(key)
        self.hits += 1
        return wav

    def put(self, key: str, wav: bytes) -> None:
        if len(wav) > self.max_bytes:
            return
        old = self._items.pop(key, None)
        if old is not None:
            self._bytes -= len(old)
        self._items[key] = wav
        self._bytes += len(wav)
        while len(self._items) > self.max_entries or self._bytes > self.max_bytes:
            _, evicted = self._items.popitem(last=False)
            self._bytes -= len(evicted)

    def __contains__(self, key: object) -> bool:
        return key in self._items

    def __len__(self) -> int:
        return len(self._items)


def normalise_tts_text(text: str) -> str:
    """Collapse whitespace so trivially different copies of an answer share a cache entry."""
    return " ".join(text.split())


@dataclass(slots=True)
class VoiceService:
    mode: Literal["gemini", "offline"]
    live_model: str
    transcribe_model: str
    tts_model: str
    transcriber: Transcriber | None = None
    token_minter: TokenMinter | None = None
    synthesizer: Synthesizer | None = None
    tts_languages: frozenset[Lang] = GEMINI_TTS_LANGUAGES
    cache: TtsCache = field(default_factory=TtsCache)
    clock: Callable[[], dt.datetime] = field(default=lambda: dt.datetime.now(dt.UTC))

    # ---- capabilities ---------------------------------------------------------------

    def capabilities(self) -> VoiceCapabilities:
        stt: dict[Lang, VoiceEngine] = {}
        tts: dict[Lang, VoiceEngine] = {}
        for lang in Lang:
            if self.mode == "gemini" and self.token_minter and lang in LIVE_STT_LANGUAGES:
                stt[lang] = VoiceEngine.GEMINI_LIVE
            elif self.mode == "gemini" and self.transcriber and lang in CLIP_STT_LANGUAGES:
                stt[lang] = VoiceEngine.GEMINI_AUDIO
            else:
                # The browser decides at run time whether it really has this language.
                stt[lang] = VoiceEngine.BROWSER
            if self.mode == "gemini" and self.synthesizer and lang in self.tts_languages:
                tts[lang] = VoiceEngine.GEMINI_TTS
            else:
                tts[lang] = VoiceEngine.BROWSER
        return VoiceCapabilities(stt=stt, tts=tts, mode=self.mode, max_clip_seconds=MAX_CLIP_SECONDS)

    # ---- recorded clip -> text ------------------------------------------------------

    async def transcribe(
        self, data: bytes, content_type: str | None, ui_language: Lang
    ) -> TranscribeResponse:
        if self.mode != "gemini" or self.transcriber is None:
            raise VoiceUnavailableError("voice_unavailable")
        mime = sniff_audio(data, content_type)
        seconds = wav_duration_seconds(data) if mime == "audio/wav" else None
        if seconds is not None and seconds > MAX_AUDIO_SECONDS:
            raise InvalidAudioError("audio_too_long", 413)
        try:
            raw = await self.transcriber(data, mime, ui_language)
        except ValidationError:
            log.warning("transcription output failed validation")
            raise VoiceUpstreamError("voice_failed") from None
        except Exception as exc:  # network, quota, safety block …
            log.warning("transcription failed: %s", type(exc).__name__)
            raise VoiceUpstreamError("voice_failed") from None

        text = "" if raw.no_speech else " ".join(raw.text.split())[:MAX_TRANSCRIPT_CHARS]
        language, variety = raw.language, raw.input_variety
        if text:
            # Deterministic cross-check: the script on the page decides, not the model's label.
            guess = detect_language(text, fallback=raw.language)
            language, variety = guess.language, guess.variety
        elif variety not in (InputVariety.SI, InputVariety.TA, InputVariety.EN):
            variety = InputVariety(language.value)
        return TranscribeResponse(
            text=text,
            language=language,
            input_variety=variety,
            model=self.transcribe_model,
            audio_retained=False,
        )

    # ---- Live API token -------------------------------------------------------------

    async def live_token(self, language: Lang) -> LiveTokenResponse:
        if self.mode != "gemini" or self.token_minter is None:
            raise VoiceUnavailableError("voice_unavailable")
        plan = live_token_plan(self.live_model, language, now=self.clock())
        try:
            token = await self.token_minter(plan.config)
        except Exception as exc:
            log.warning("live token creation failed: %s", type(exc).__name__)
            raise VoiceUpstreamError("voice_failed") from None
        return LiveTokenResponse(
            token=token,
            model=self.live_model,
            expires_at=plan.expires_at,
            new_session_expires_at=plan.new_session_expires_at,
            api_version=LIVE_API_VERSION,
            language=language,
        )

    # ---- read-aloud -----------------------------------------------------------------

    def is_cached(self, text: str, language: Lang) -> bool:
        """True if this read-aloud is already in memory (served without calling Gemini)."""
        return TtsCache.key(language, normalise_tts_text(text)) in self.cache

    async def tts(self, text: str, language: Lang) -> bytes:
        if self.mode != "gemini" or self.synthesizer is None:
            raise VoiceUnavailableError("voice_unavailable")
        if language not in self.tts_languages:
            raise TtsUnsupportedLanguageError("tts_unsupported_language")
        clean = normalise_tts_text(text)
        key = TtsCache.key(language, clean)
        hit = self.cache.get(key)
        if hit is not None:
            return hit
        try:
            audio, mime = await self.synthesizer(clean, language)
        except Exception as exc:
            log.warning("tts failed: %s", type(exc).__name__)
            raise VoiceUpstreamError("voice_failed") from None
        if not audio:
            raise VoiceUpstreamError("voice_failed")
        wav = ensure_wav(audio, mime)
        self.cache.put(key, wav)
        return wav
