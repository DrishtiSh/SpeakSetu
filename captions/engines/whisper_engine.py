import asyncio
import os

import numpy as np
from faster_whisper import WhisperModel

from .base import SttEngine

# Two separate models, not one multilingual model for everyone: base.en is
# noticeably faster and more accurate for English, and every English
# speaker would otherwise pay the multilingual model's ~3-4x CPU cost on
# every segment just so Hindi/Hinglish speakers could also be handled by
# the same instance. See engines/__init__.py's build_engine, which loads
# one WhisperEngine per language from these.
EN_MODEL_SIZE = os.environ.get("WHISPER_MODEL_SIZE_EN", "base.en")
MULTI_MODEL_SIZE = os.environ.get("WHISPER_MODEL_SIZE_MULTI", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")


def load_english_model() -> WhisperModel:
    """Loaded once per worker process — see agent.py's prewarm_fnc."""
    return WhisperModel(EN_MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)


def load_multilingual_model() -> WhisperModel:
    """Loaded once per worker process — see agent.py's prewarm_fnc. Used for
    every Hindi/Hinglish draft (always — see SarvamEngine's docstring for
    why drafts never call Sarvam), and for Hindi/Hinglish finals too when
    Sarvam isn't configured.
    """
    return WhisperModel(MULTI_MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)


class WhisperEngine(SttEngine):
    """Self-hosted faster-whisper, fixed to one language per instance (see
    load_english_model/load_multilingual_model above) — runs locally, free,
    batch (not streaming).
    """

    def __init__(self, model: WhisperModel, language: str):
        self._model = model
        # Whisper has no "hinglish" language code; "hi" is the closest real
        # option and often keeps English loanwords as-is anyway, so this is
        # a reasonable (if less reliable than Sarvam's codemix mode)
        # approximation for a Hinglish speaker's drafts, or their finals too
        # when no Sarvam key is configured.
        self._language = "hi" if language == "hinglish" else language

    async def transcribe(self, samples: np.ndarray, sample_rate: int, language: str = "en", is_final: bool = True) -> str:
        # language/is_final are accepted for interface symmetry with
        # SttEngine but unused: this instance's language is fixed at
        # construction, and Whisper doesn't care whether it's a draft.
        # ctranslate2's inference call is blocking C++ code that releases the
        # GIL, so running it in the default executor keeps the agent's event
        # loop free for other speakers' audio and VAD processing meanwhile.
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(None, self._transcribe_sync, samples)

    def _transcribe_sync(self, samples: np.ndarray) -> str:
        segments, _ = self._model.transcribe(
            samples,
            language=self._language,
            vad_filter=False,  # agent.py already segments on Silero VAD
            condition_on_previous_text=False,  # each segment is transcribed fresh/independently
        )
        return " ".join(segment.text.strip() for segment in segments).strip()
