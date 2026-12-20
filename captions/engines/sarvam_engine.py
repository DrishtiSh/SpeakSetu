import io
import os
import wave

import aiohttp
import numpy as np

from .base import SttEngine

SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"
SARVAM_MODEL = os.environ.get("SARVAM_MODEL", "saaras:v4")
# The API rejects any single request over 30s of audio ("Audio duration
# exceeds the maximum limit of 30 seconds") -- split a long final segment
# (VAD only fires end-of-speech on a pause, so a long monologue can exceed
# this) at a safety margin below that, and stitch the pieces' text back
# together, rather than truncating and losing part of what was said.
MAX_CHUNK_SECONDS = 25
REQUEST_TIMEOUT_S = 20


def _wav_bytes(samples: np.ndarray, sample_rate: int) -> bytes:
    pcm16 = np.clip(samples * 32768.0, -32768, 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(pcm16.tobytes())
    return buf.getvalue()


class SarvamEngine(SttEngine):
    """Hosted engine (api.sarvam.ai, model saaras:v4) for Hindi and Hinglish
    finals -- far more accurate at both than a generic multilingual Whisper
    model, and the only thing here that understands code-mixed speech
    natively via its "codemix" mode. Needs SARVAM_API_KEY; EngineRouter only
    ever routes here when that key is set and the segment is a final, not a
    draft: a draft fires every ~2s while someone's still talking, so calling
    a paid REST API for every one of them is roughly 30 calls/minute per
    Hindi speaker -- expensive, a real rate-limit risk, and slower than just
    using the free local model for the throwaway interim text. Only the one
    final per segment is worth paying for.

    Always produces native-script text (Devanagari for Hindi, naturally
    mixed for Hinglish) -- romanization is a client-side viewer preference
    (web/src/lib/transliterate.js), not something requested from the API.
    """

    def __init__(self, api_key: str):
        self._api_key = api_key
        # Created lazily on first use (inside a running event loop), then
        # reused for the engine's lifetime -- a fresh ClientSession per
        # request is wasteful (no connection reuse, aiohttp itself warns
        # about unclosed sessions) and this engine lives for the worker
        # process' whole lifetime (see agent.py's prewarm_fnc).
        self._session: aiohttp.ClientSession | None = None

    async def _get_session(self) -> aiohttp.ClientSession:
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession()
        return self._session

    async def transcribe(self, samples: np.ndarray, sample_rate: int, language: str = "hi", is_final: bool = True) -> str:
        if samples.size == 0:
            return ""
        mode = "codemix" if language == "hinglish" else "transcribe"
        chunk_samples = MAX_CHUNK_SECONDS * sample_rate
        if samples.size <= chunk_samples:
            return await self._transcribe_chunk(samples, sample_rate, mode)
        parts = []
        for start in range(0, samples.size, chunk_samples):
            part = await self._transcribe_chunk(samples[start : start + chunk_samples], sample_rate, mode)
            if part:
                parts.append(part)
        return " ".join(parts)

    async def _transcribe_chunk(self, samples: np.ndarray, sample_rate: int, mode: str) -> str:
        wav_bytes = _wav_bytes(samples, sample_rate)
        form = aiohttp.FormData()
        form.add_field("file", wav_bytes, filename="audio.wav", content_type="audio/wav")
        form.add_field("model", SARVAM_MODEL)
        form.add_field("language_code", "hi-IN")
        form.add_field("mode", mode)
        try:
            session = await self._get_session()
            async with session.post(
                SARVAM_STT_URL,
                data=form,
                headers={"api-subscription-key": self._api_key},
                timeout=aiohttp.ClientTimeout(total=REQUEST_TIMEOUT_S),
            ) as resp:
                body = await resp.json(content_type=None)
                if resp.status != 200:
                    print(f"[sarvam] HTTP {resp.status}: {body}")
                    return ""
                return (body.get("transcript") or "").strip()
        except (TimeoutError, aiohttp.ClientError) as err:
            print(f"[sarvam] request failed: {err}")
            return ""
