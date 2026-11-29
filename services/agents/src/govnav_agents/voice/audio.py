"""Small, dependency-free audio helpers: container sniffing, WAV duration and WAV wrapping.

Uploaded audio is identified from its magic bytes; the client's Content-Type is a
hint only. Nothing here writes audio anywhere.
"""

from __future__ import annotations

import re
import struct
from collections.abc import Callable

MAX_AUDIO_BYTES = 4 * 1024 * 1024
MAX_AUDIO_SECONDS = 60
TTS_SAMPLE_RATE = 24_000

# Content-Types a browser may send for a recorded clip (codec parameters are stripped).
ACCEPTED_CONTENT_TYPES = frozenset(
    {
        "audio/webm",
        "video/webm",  # some browsers label audio-only WebM this way
        "audio/ogg",
        "audio/wav",
        "audio/wave",
        "audio/x-wav",
        "audio/vnd.wave",
        "audio/mp4",
        "audio/x-m4a",
        "audio/m4a",
        "audio/aac",
        "audio/mpeg",
        "audio/mp3",
        "application/octet-stream",
    }
)


class InvalidAudioError(ValueError):
    """An upload that is empty, too big, too long or not a supported audio container."""

    def __init__(self, detail: str, status_code: int = 415) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _is_mpeg(b: bytes) -> bool:
    return b[:3] == b"ID3" or (len(b) > 1 and b[0] == 0xFF and (b[1] & 0xE0) == 0xE0)


# MIME types are the ones the Gemini API lists for audio understanding.
_SIGNATURES: tuple[tuple[str, Callable[[bytes], bool]], ...] = (
    ("audio/wav", lambda b: b[:4] == b"RIFF" and b[8:12] == b"WAVE"),
    ("audio/webm", lambda b: b[:4] == b"\x1a\x45\xdf\xa3"),
    ("audio/ogg", lambda b: b[:4] == b"OggS"),
    ("audio/m4a", lambda b: b[4:8] == b"ftyp"),  # MP4/M4A container (Safari)
    ("audio/mpeg", _is_mpeg),
)


def base_content_type(value: str | None) -> str:
    """``"audio/webm;codecs=opus"`` -> ``"audio/webm"``."""
    return (value or "").split(";", 1)[0].strip().lower()


def sniff_audio(data: bytes, content_type: str | None = None) -> str:
    """Return the audio MIME type from magic bytes, or raise :class:`InvalidAudioError`."""
    if not data:
        raise InvalidAudioError("empty_audio", 400)
    if len(data) > MAX_AUDIO_BYTES:
        raise InvalidAudioError("audio_too_large", 413)
    declared = base_content_type(content_type)
    if declared and declared not in ACCEPTED_CONTENT_TYPES:
        raise InvalidAudioError("unsupported_audio")
    for mime, check in _SIGNATURES:
        if check(data):
            return mime
    raise InvalidAudioError("unsupported_audio")


def wav_duration_seconds(data: bytes) -> float | None:
    """Duration of a RIFF/WAVE file from its ``fmt `` and ``data`` chunks (None if unknown)."""
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        return None
    pos = 12
    byte_rate: int | None = None
    while pos + 8 <= len(data):
        chunk_id = data[pos : pos + 4]
        (size,) = struct.unpack_from("<I", data, pos + 4)
        body = pos + 8
        if chunk_id == b"fmt " and size >= 16 and body + 16 <= len(data):
            (byte_rate,) = struct.unpack_from("<I", data, body + 8)
        elif chunk_id == b"data":
            if not byte_rate:
                return None
            # Streaming writers may leave the size as 0 or 0xFFFFFFFF; trust the bytes we have.
            available = len(data) - body
            usable = available if size in (0, 0xFFFFFFFF) else min(size, available)
            return usable / byte_rate
        pos = body + size + (size & 1)
    return None


def pcm_to_wav(
    pcm: bytes, sample_rate: int = TTS_SAMPLE_RATE, channels: int = 1, sample_width: int = 2
) -> bytes:
    """Wrap headerless little-endian PCM in a 44-byte RIFF/WAVE header."""
    byte_rate = sample_rate * channels * sample_width
    block_align = channels * sample_width
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(pcm),
        b"WAVE",
        b"fmt ",
        16,  # PCM fmt chunk size
        1,  # audio format: PCM
        channels,
        sample_rate,
        byte_rate,
        block_align,
        sample_width * 8,
        b"data",
        len(pcm),
    )
    return header + pcm


_RATE = re.compile(r"rate=(\d{4,6})")


def ensure_wav(data: bytes, mime_type: str | None) -> bytes:
    """Gemini TTS returns either a complete WAV or raw ``audio/L16`` PCM; always return WAV."""
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return data
    match = _RATE.search(mime_type or "")
    rate = int(match.group(1)) if match else TTS_SAMPLE_RATE
    return pcm_to_wav(data, sample_rate=rate)
