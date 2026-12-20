import asyncio
import os

import numpy as np
from faster_whisper import WhisperModel

from .base import SttEngine

# Multilingual, not base.en: Hindi/Hinglish captions need this model to
# transcribe Hindi at all, which an English-only model can't do. Slower and
# very slightly less accurate on English than base.en at the same size --
# tune via WHISPER_MODEL_SIZE if that tradeoff doesn't fit your hardware
# (e.g. "base" is cheaper but noticeably worse at Hindi; "medium" is the
# other direction).
MODEL_SIZE = os.environ.get("WHISPER_MODEL_SIZE", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")


def load_model() -> WhisperModel:
    """Loads the model once per worker process — see agent.py's prewarm_fnc."""
    return WhisperModel(MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)


class WhisperEngine(SttEngine):
    """Self-hosted faster-whisper. Runs locally, free, batch (not streaming).

    The fallback path for Hindi/Hinglish when SarvamEngine isn't configured
    (no SARVAM_API_KEY, or STT_ENGINE isn't "sarvam") — see engines/__init__.py.
    """

    def __init__(self, model: WhisperModel):
        self._model = model

    async def transcribe(
        self, samples: np.ndarray, sample_rate: int, language: str = "en", script: str = "devanagari"
    ) -> str:
        # Whisper has no "hinglish" language code; "hi" is the closest real
        # option and often keeps English loanwords as-is anyway, so this is
        # a reasonable (if less reliable than Sarvam's codemix mode)
        # approximation when a Hinglish speaker has no Sarvam key configured.
        whisper_lang = "hi" if language == "hinglish" else language
        # ctranslate2's inference call is blocking C++ code that releases the
        # GIL, so running it in the default executor keeps the agent's event
        # loop free for other speakers' audio and VAD processing meanwhile.
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(None, self._transcribe_sync, samples, sample_rate, whisper_lang)

    def _transcribe_sync(self, samples: np.ndarray, sample_rate: int, language: str) -> str:
        segments, _ = self._model.transcribe(
            samples,
            language=language,
            vad_filter=False,  # agent.py already segments on Silero VAD
            condition_on_previous_text=False,  # each segment is transcribed fresh/independently
        )
        return " ".join(segment.text.strip() for segment in segments).strip()
