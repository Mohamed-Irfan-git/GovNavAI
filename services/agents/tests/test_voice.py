"""Voice: capabilities, clip transcription, Live tokens and read-aloud, all with fakes."""

from __future__ import annotations

import datetime as dt
import struct
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from google.genai import types

from govnav_agents.agents.deps import Deps
from govnav_agents.api.main import create_app
from govnav_agents.llm.schema import for_gemini
from govnav_agents.schemas import InputVariety, Lang
from govnav_agents.voice.audio import (
    MAX_AUDIO_BYTES,
    InvalidAudioError,
    ensure_wav,
    pcm_to_wav,
    sniff_audio,
    wav_duration_seconds,
)
from govnav_agents.voice.gemini import (
    LIVE_API_VERSION,
    LIVE_SYSTEM_INSTRUCTION,
    TRANSCRIBE_MAX_OUTPUT_TOKENS,
    ClipTranscript,
    transcription_config,
)
from govnav_agents.voice.service import TtsCache, VoiceService

WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 128
OGG = b"OggS" + b"\x00" * 128
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64
NOW = dt.datetime(2026, 11, 28, 9, 0, tzinfo=dt.UTC)


def _wav(seconds: float, rate: int = 16_000) -> bytes:
    return pcm_to_wav(b"\x00\x00" * int(seconds * rate), sample_rate=rate)


class FakeTranscriber:
    def __init__(self, result: ClipTranscript | Exception) -> None:
        self.result = result
        self.calls: list[tuple[int, str, Lang]] = []

    async def __call__(self, audio: bytes, mime: str, ui_language: Lang) -> ClipTranscript:
        self.calls.append((len(audio), mime, ui_language))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


class FakeMinter:
    def __init__(self) -> None:
        self.configs: list[types.CreateAuthTokenConfig] = []

    async def __call__(self, config: types.CreateAuthTokenConfig) -> str:
        self.configs.append(config)
        return "auth_tokens/fake-token"


class FakeSynth:
    def __init__(self, mime: str = "audio/L16;codec=pcm;rate=24000") -> None:
        self.mime = mime
        self.calls: list[tuple[str, Lang]] = []

    async def __call__(self, text: str, language: Lang) -> tuple[bytes, str]:
        self.calls.append((text, language))
        return b"\x01\x00" * 2400, self.mime


def _online(**over: Any) -> VoiceService:
    kw: dict[str, Any] = {
        "mode": "gemini",
        "live_model": "gemini-live-test",
        "transcribe_model": "gemini-flash-test",
        "tts_model": "gemini-tts-test",
        "transcriber": FakeTranscriber(
            ClipTranscript(text="x", language=Lang.EN, inputVariety=InputVariety.EN)
        ),
        "token_minter": FakeMinter(),
        "synthesizer": FakeSynth(),
        "clock": lambda: NOW,
    }
    kw.update(over)
    return VoiceService(**kw)


@pytest.fixture()
def client(deps: Deps) -> Iterator[TestClient]:
    with TestClient(create_app(deps)) as c:
        yield c


# ---- audio helpers ---------------------------------------------------------------------


def test_wav_header_is_correct_for_24khz_mono_pcm() -> None:
    pcm = b"\x01\x02" * 1000
    wav = pcm_to_wav(pcm)
    assert len(wav) == 44 + len(pcm)
    riff, size, wave, fmt, fmt_size, audio_format, channels, rate, byte_rate, align, bits, data, data_size = (
        struct.unpack_from("<4sI4s4sIHHIIHH4sI", wav)
    )
    assert (riff, wave, fmt, data) == (b"RIFF", b"WAVE", b"fmt ", b"data")
    assert size == 36 + len(pcm)
    assert (fmt_size, audio_format, channels, rate, bits) == (16, 1, 1, 24_000, 16)
    assert byte_rate == 48_000 and align == 2
    assert data_size == len(pcm)
    assert wav[44:] == pcm
    assert wav_duration_seconds(wav) == pytest.approx(len(pcm) / 48_000)


def test_ensure_wav_wraps_raw_pcm_and_keeps_existing_wav() -> None:
    raw = b"\x00\x01" * 160
    wrapped = ensure_wav(raw, "audio/L16;codec=pcm;rate=16000")
    assert wrapped[:4] == b"RIFF" and struct.unpack_from("<I", wrapped, 24)[0] == 16_000
    already = _wav(0.1)
    assert ensure_wav(already, "audio/wav") is already


@pytest.mark.parametrize(
    ("data", "declared", "expected"),
    [
        (WEBM, "audio/webm;codecs=opus", "audio/webm"),
        (OGG, "audio/ogg", "audio/ogg"),
        (_wav(0.2), "audio/wav", "audio/wav"),
        (MP4, "audio/mp4", "audio/m4a"),
        (b"ID3" + b"\x00" * 64, "audio/mpeg", "audio/mpeg"),
        (WEBM, None, "audio/webm"),
    ],
)
def test_sniff_audio_uses_magic_bytes(data: bytes, declared: str | None, expected: str) -> None:
    assert sniff_audio(data, declared) == expected


def test_sniff_audio_rejects_bad_uploads() -> None:
    with pytest.raises(InvalidAudioError) as e:
        sniff_audio(b"")
    assert e.value.status_code == 400
    with pytest.raises(InvalidAudioError) as e:
        sniff_audio(WEBM + b"\x00" * MAX_AUDIO_BYTES)
    assert e.value.status_code == 413
    with pytest.raises(InvalidAudioError) as e:
        sniff_audio(b"\x89PNG\r\n\x1a\n" + b"\x00" * 64, "image/png")
    assert e.value.detail == "unsupported_audio"
    with pytest.raises(InvalidAudioError):
        sniff_audio(b"%PDF-1.7" + b"\x00" * 64, "audio/webm")  # declared audio, isn't


# ---- capabilities ----------------------------------------------------------------------


def test_capabilities_offline_uses_the_browser_everywhere(client: TestClient) -> None:
    res = client.get("/v1/voice/capabilities")
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "offline"
    assert body["stt"] == {"si": "browser", "ta": "browser", "en": "browser"}
    assert body["tts"] == {"si": "browser", "ta": "browser", "en": "browser"}
    assert body["maxClipSeconds"] == 30


def test_capabilities_gemini_picks_best_engine_per_language(client: TestClient) -> None:
    client.app.state.voice = _online()  # type: ignore[attr-defined]
    body = client.get("/v1/voice/capabilities").json()
    assert body["mode"] == "gemini"
    assert set(body["stt"].values()) == {"gemini-live"}
    assert set(body["tts"].values()) == {"gemini-tts"}


def test_capabilities_fall_back_per_language() -> None:
    caps = _online(token_minter=None, tts_languages=frozenset({Lang.EN, Lang.TA})).capabilities()
    assert caps.stt[Lang.SI].value == "gemini-audio"
    assert caps.tts[Lang.EN].value == "gemini-tts"
    assert caps.tts[Lang.SI].value == "browser"


# ---- transcribe ------------------------------------------------------------------------


def test_transcribe_offline_is_a_clean_503(client: TestClient) -> None:
    res = client.post("/v1/voice/transcribe", files={"audio": ("clip.webm", WEBM, "audio/webm")})
    assert res.status_code == 503
    assert res.json() == {"detail": "voice_unavailable"}


def test_transcribe_returns_checked_text_and_never_keeps_audio(client: TestClient) -> None:
    fake = FakeTranscriber(
        ClipTranscript(
            text="  මට income certificate  එකක් ඕන ", language=Lang.EN, inputVariety=InputVariety.EN
        )
    )
    client.app.state.voice = _online(transcriber=fake)  # type: ignore[attr-defined]
    res = client.post(
        "/v1/voice/transcribe",
        files={"audio": ("clip.webm", WEBM, "audio/webm;codecs=opus")},
        data={"language": "si"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["text"] == "මට income certificate එකක් ඕන"
    # The script decides, not the model's label.
    assert body["language"] == "si" and body["inputVariety"] == "si"
    assert body["audioRetained"] is False
    assert body["model"] == "gemini-flash-test"
    assert fake.calls == [(len(WEBM), "audio/webm", Lang.SI)]


def test_transcribe_no_speech_returns_empty_text(client: TestClient) -> None:
    fake = FakeTranscriber(
        ClipTranscript(text="hmm", language=Lang.TA, inputVariety=InputVariety.TA, noSpeech=True)
    )
    client.app.state.voice = _online(transcriber=fake)  # type: ignore[attr-defined]
    body = client.post("/v1/voice/transcribe", files={"audio": ("c.ogg", OGG, "audio/ogg")}).json()
    assert body["text"] == "" and body["language"] == "ta"


def test_transcribe_enforces_size_mime_and_length(client: TestClient) -> None:
    fake = FakeTranscriber(ClipTranscript(text="x", language=Lang.EN, inputVariety=InputVariety.EN))
    client.app.state.voice = _online(transcriber=fake)  # type: ignore[attr-defined]
    too_big = client.post(
        "/v1/voice/transcribe", files={"audio": ("c.webm", WEBM + b"\x00" * MAX_AUDIO_BYTES, "audio/webm")}
    )
    assert too_big.status_code == 413
    wrong = client.post("/v1/voice/transcribe", files={"audio": ("c.txt", b"hello there", "text/plain")})
    assert wrong.status_code == 415
    too_long = client.post("/v1/voice/transcribe", files={"audio": ("c.wav", _wav(61), "audio/wav")})
    assert too_long.status_code == 413 and too_long.json()["detail"] == "audio_too_long"
    assert fake.calls == []  # nothing reached Gemini


def test_transcribe_upstream_failure_is_502(client: TestClient) -> None:
    client.app.state.voice = _online(transcriber=FakeTranscriber(RuntimeError("quota")))  # type: ignore[attr-defined]
    res = client.post("/v1/voice/transcribe", files={"audio": ("c.webm", WEBM, "audio/webm")})
    assert res.status_code == 502 and res.json()["detail"] == "voice_failed"


def test_transcribe_never_spools_the_clip_to_disk(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import tempfile

    rolled: list[int] = []
    real_rollover = tempfile.SpooledTemporaryFile.rollover

    def spy(self: Any) -> None:
        rolled.append(1)
        real_rollover(self)

    monkeypatch.setattr(tempfile.SpooledTemporaryFile, "rollover", spy)
    fake = FakeTranscriber(ClipTranscript(text="hello", language=Lang.EN, inputVariety=InputVariety.EN))
    client.app.state.voice = _online(transcriber=fake)  # type: ignore[attr-defined]
    # A 3 MB clip: over Starlette's 1 MB default spool size, under the 4 MB clip limit.
    big = WEBM + b"\x00" * (3 * 1024 * 1024)
    res = client.post(
        "/v1/voice/transcribe", files={"audio": ("c.webm", big, "audio/webm")}, data={"language": "en"}
    )
    assert res.status_code == 200, res.text
    assert rolled == []
    assert fake.calls == [(len(big), "audio/webm", Lang.EN)]


def test_transcribe_refuses_oversized_bodies_before_parsing(client: TestClient) -> None:
    fake = FakeTranscriber(ClipTranscript(text="x", language=Lang.EN, inputVariety=InputVariety.EN))
    client.app.state.voice = _online(transcriber=fake)  # type: ignore[attr-defined]
    huge = WEBM + b"\x00" * (5 * 1024 * 1024)
    res = client.post("/v1/voice/transcribe", files={"audio": ("c.webm", huge, "audio/webm")})
    assert res.status_code == 413 and res.json()["detail"] == "audio_too_large"

    # A chunked body (no Content-Length) is counted as it arrives.
    def chunks() -> Iterator[bytes]:
        for _ in range(6):
            yield b"\x00" * (1024 * 1024)

    chunked = client.post(
        "/v1/voice/transcribe",
        content=chunks(),
        headers={"content-type": "multipart/form-data; boundary=x"},
    )
    assert chunked.status_code == 413
    assert fake.calls == []


def test_transcribe_validates_the_form(client: TestClient) -> None:
    client.app.state.voice = _online()  # type: ignore[attr-defined]
    no_file = client.post(
        "/v1/voice/transcribe", data={"language": "si"}, files={"other": ("x", b"1", "text/plain")}
    )
    assert no_file.status_code == 422
    bad_lang = client.post(
        "/v1/voice/transcribe", files={"audio": ("c.webm", WEBM, "audio/webm")}, data={"language": "fr"}
    )
    assert bad_lang.status_code == 422
    not_multipart = client.post("/v1/voice/transcribe", json={"language": "si"})
    assert not_multipart.status_code == 415


def test_transcription_config_keeps_thinking_out_of_the_output_budget() -> None:
    gemini3 = transcription_config("gemini-3.8-flash")
    assert gemini3.max_output_tokens == TRANSCRIBE_MAX_OUTPUT_TOKENS >= 2048
    assert gemini3.thinking_config is not None
    # Gemini 3+ Flash rejects MINIMAL (400), so it gets LOW; Flash-Lite accepts MINIMAL.
    assert gemini3.thinking_config.thinking_level == types.ThinkingLevel.LOW
    lite = transcription_config("gemini-3.5-flash-lite").thinking_config
    assert lite is not None and lite.thinking_level == types.ThinkingLevel.MINIMAL
    assert gemini3.response_schema is for_gemini(ClipTranscript) and gemini3.temperature == 0.0
    gemini2 = transcription_config("gemini-2.5-flash")
    assert gemini2.thinking_config is not None and gemini2.thinking_config.thinking_budget == 0


def test_transcribe_is_rate_limited(client: TestClient) -> None:
    client.app.state.voice = _online()  # type: ignore[attr-defined]
    codes = [
        client.post("/v1/voice/transcribe", files={"audio": ("c.webm", WEBM, "audio/webm")}).status_code
        for _ in range(6)
    ]
    assert 429 in codes


# ---- live token ------------------------------------------------------------------------


def test_live_token_offline_is_503(client: TestClient) -> None:
    res = client.post("/v1/voice/live-token", json={"language": "si"})
    assert res.status_code == 503 and res.json() == {"detail": "voice_unavailable"}


def test_live_token_is_single_use_short_lived_and_locked(client: TestClient) -> None:
    minter = FakeMinter()
    client.app.state.voice = _online(token_minter=minter)  # type: ignore[attr-defined]
    res = client.post("/v1/voice/live-token", json={"language": "ta"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["token"] == "auth_tokens/fake-token"
    assert body["model"] == "gemini-live-test"
    assert body["apiVersion"] == LIVE_API_VERSION
    assert body["language"] == "ta"
    assert dt.datetime.fromisoformat(body["expiresAt"]) == NOW + dt.timedelta(minutes=2)
    assert dt.datetime.fromisoformat(body["newSessionExpiresAt"]) == NOW + dt.timedelta(minutes=1)

    (cfg,) = minter.configs
    assert cfg.uses == 1
    assert cfg.expire_time == NOW + dt.timedelta(minutes=2)
    assert cfg.new_session_expire_time == NOW + dt.timedelta(minutes=1)
    assert cfg.lock_additional_fields is None  # no field mask: every setup field is locked
    constraints = cfg.live_connect_constraints
    assert constraints is not None and constraints.model == "gemini-live-test"
    live = constraints.config
    assert live is not None
    assert live.input_audio_transcription is not None
    assert live.input_audio_transcription.language_codes == ["ta", "en"]
    assert live.system_instruction == LIVE_SYSTEM_INSTRUCTION
    assert live.response_modalities == [types.Modality.AUDIO]
    assert cfg.http_options is not None and cfg.http_options.api_version == LIVE_API_VERSION


def test_live_token_rejects_unknown_language(client: TestClient) -> None:
    client.app.state.voice = _online()  # type: ignore[attr-defined]
    assert client.post("/v1/voice/live-token", json={"language": "fr"}).status_code == 422
    assert client.post("/v1/voice/live-token", json={"language": "si", "model": "x"}).status_code == 422


# ---- tts -------------------------------------------------------------------------------


def test_tts_offline_is_503(client: TestClient) -> None:
    res = client.post("/v1/voice/tts", json={"text": "Hello", "language": "en"})
    assert res.status_code == 503 and res.json() == {"detail": "voice_unavailable"}


def test_tts_returns_wav_and_caches_repeats(client: TestClient) -> None:
    synth = FakeSynth()
    client.app.state.voice = _online(synthesizer=synth)  # type: ignore[attr-defined]
    first = client.post("/v1/voice/tts", json={"text": "ආදායම් සහතිකය.  නොමිලේ.", "language": "si"})
    assert first.status_code == 200
    assert first.headers["content-type"] == "audio/wav"
    assert first.content[:4] == b"RIFF" and first.content[8:12] == b"WAVE"
    assert struct.unpack_from("<I", first.content, 24)[0] == 24_000
    again = client.post("/v1/voice/tts", json={"text": "ආදායම් සහතිකය. නොමිලේ.", "language": "si"})
    assert again.content == first.content
    assert len(synth.calls) == 1  # whitespace-normalised cache hit
    other_lang = client.post("/v1/voice/tts", json={"text": "ආදායම් සහතිකය. නොමිලේ.", "language": "ta"})
    assert other_lang.status_code == 200 and len(synth.calls) == 2


def test_tts_unsupported_language_is_422(client: TestClient) -> None:
    client.app.state.voice = _online(tts_languages=frozenset({Lang.EN}))  # type: ignore[attr-defined]
    res = client.post("/v1/voice/tts", json={"text": "வணக்கம்", "language": "ta"})
    assert res.status_code == 422 and res.json() == {"detail": "tts_unsupported_language"}


def test_tts_validates_input(client: TestClient) -> None:
    client.app.state.voice = _online()  # type: ignore[attr-defined]
    assert client.post("/v1/voice/tts", json={"text": "", "language": "en"}).status_code == 422
    assert client.post("/v1/voice/tts", json={"text": "x" * 1501, "language": "en"}).status_code == 422


def test_tts_cache_is_lru_and_byte_bounded() -> None:
    cache = TtsCache(max_entries=2, max_bytes=10)
    cache.put("a", b"1234")
    cache.put("b", b"5678")
    assert cache.get("a") == b"1234"  # a is now most recent
    cache.put("c", b"90")
    assert "b" not in cache and "a" in cache and "c" in cache
    cache.put("d", b"123456789")  # forces out older entries to stay under 10 bytes
    assert "d" in cache and len(cache) == 1
    cache.put("huge", b"x" * 11)
    assert "huge" not in cache
    assert TtsCache.key(Lang.SI, "x") != TtsCache.key(Lang.TA, "x")
