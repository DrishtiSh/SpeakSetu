import os

import numpy as np

from .base import SttEngine
from .whisper_engine import WhisperEngine, load_model as load_whisper_model
from .sarvam_engine import SarvamEngine


class EngineRouter(SttEngine):
    """Picks a backend per call based on the speaker's chosen language, not
    one engine for the whole process: English always stays on the local
    Whisper model (fast, free, no reason to send it anywhere), while Hindi
    and Hinglish go to Sarvam when it's configured, falling back to the
    same Whisper model (with a Hindi language hint) otherwise.
    """

    def __init__(self, whisper: WhisperEngine, sarvam: SarvamEngine | None):
        self._whisper = whisper
        self._sarvam = sarvam

    async def transcribe(
        self, samples: np.ndarray, sample_rate: int, language: str = "en", script: str = "devanagari"
    ) -> str:
        if language in ("hi", "hinglish") and self._sarvam:
            return await self._sarvam.transcribe(samples, sample_rate, language, script)
        return await self._whisper.transcribe(samples, sample_rate, language, script)

    def name_for(self, language: str) -> str:
        """Which backend transcribe() will actually use for this language —
        for caption_segments.engine (record-keeping, and the planned Whisper-
        vs-Sarvam accuracy study), not for picking the engine itself.
        """
        return "sarvam" if language in ("hi", "hinglish") and self._sarvam else "faster_whisper"


def build_engine(*, whisper_model=None) -> EngineRouter:
    # STT_ENGINE opts Hindi/Hinglish speakers into Sarvam; it has no effect
    # on English, which always uses the local model. Mirrors this project's
    # existing pattern of a blank/absent key quietly no-op'ing rather than
    # erroring (see GEMINI_API_KEY) -- STT_ENGINE=sarvam with no key set just
    # falls back to Whisper instead of failing to start.
    wants_sarvam = os.environ.get("STT_ENGINE", "faster_whisper") == "sarvam"
    sarvam_key = os.environ.get("SARVAM_API_KEY", "").strip()
    sarvam = SarvamEngine(sarvam_key) if (wants_sarvam and sarvam_key) else None
    whisper = WhisperEngine(whisper_model or load_whisper_model())
    return EngineRouter(whisper, sarvam)
