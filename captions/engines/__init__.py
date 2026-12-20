import os

import numpy as np

from .base import SttEngine
from .whisper_engine import WhisperEngine, load_english_model, load_multilingual_model
from .sarvam_engine import SarvamEngine


class EngineRouter(SttEngine):
    """Picks a backend per call based on the speaker's language AND whether
    this is a draft or a final (see base.py's docstring for why that
    matters): English always stays on the local base.en model. Hindi and
    Hinglish drafts always stay on the local multilingual model too --
    Sarvam is a paid REST call per request, and a throwaway draft isn't
    worth that cost every ~2 seconds. Only a Hindi/Hinglish FINAL goes to
    Sarvam, and only when it's configured; otherwise it falls back to the
    same local multilingual model.
    """

    def __init__(self, whisper_en: WhisperEngine, whisper_multi: WhisperEngine, sarvam: SarvamEngine | None):
        self._whisper_en = whisper_en
        self._whisper_multi = whisper_multi
        self._sarvam = sarvam

    async def transcribe(self, samples: np.ndarray, sample_rate: int, language: str = "en", is_final: bool = True) -> str:
        if language in ("hi", "hinglish"):
            if is_final and self._sarvam:
                return await self._sarvam.transcribe(samples, sample_rate, language)
            return await self._whisper_multi.transcribe(samples, sample_rate)
        return await self._whisper_en.transcribe(samples, sample_rate)

    def name_for(self, language: str, is_final: bool) -> str:
        """Which backend transcribe() will actually use — for
        caption_segments.engine (record-keeping, and the planned Whisper-
        vs-Sarvam accuracy study), not for picking the engine itself.
        """
        return "sarvam" if (language in ("hi", "hinglish") and is_final and self._sarvam) else "faster_whisper"


def build_engine(*, whisper_en_model=None, whisper_multi_model=None) -> EngineRouter:
    # STT_ENGINE opts Hindi/Hinglish FINALS into Sarvam; it has no effect on
    # English, and no effect on drafts (see EngineRouter's docstring).
    # Mirrors this project's existing pattern of a blank/absent key quietly
    # no-op'ing rather than erroring (see GEMINI_API_KEY) -- STT_ENGINE=sarvam
    # with no key set just falls back to Whisper instead of failing to start.
    wants_sarvam = os.environ.get("STT_ENGINE", "faster_whisper") == "sarvam"
    sarvam_key = os.environ.get("SARVAM_API_KEY", "").strip()
    sarvam = SarvamEngine(sarvam_key) if (wants_sarvam and sarvam_key) else None
    whisper_en = WhisperEngine(whisper_en_model or load_english_model(), "en")
    # Always loaded, even when Sarvam handles finals: every Hindi/Hinglish
    # DRAFT still needs it (see EngineRouter above).
    whisper_multi = WhisperEngine(whisper_multi_model or load_multilingual_model(), "hi")
    return EngineRouter(whisper_en, whisper_multi, sarvam)
