import os

import numpy as np

from .base import SttEngine
from .whisper_engine import WhisperEngine, load_english_model, load_multilingual_model
from .sarvam_engine import SarvamEngine


class EngineRouter(SttEngine):
    """Picks a backend per call based on the speaker's language: English
    always stays on the local base.en model. Hindi and Hinglish go to
    Sarvam whenever it's configured -- finals AND drafts -- and fall back to
    the local multilingual Whisper model only when it isn't.

    Hindi/Hinglish drafts used to stay on local Whisper `small` to avoid a
    paid call every ~2 seconds, but the accuracy study
    (scripts/accuracy_study.py on 90 real clips) showed that model at ~59%
    word error rate on Hindi and ~82% on Hinglish, vs ~11% / ~47% for
    Sarvam. Those drafts were mostly garbled text that then visibly flipped
    to a different final. agent.py now keeps the cost down differently: a
    "…" placeholder while someone starts talking, and a Sarvam draft only
    every SARVAM_DRAFT_INTERVAL_S seconds of continuous speech (see
    caption_speaker), instead of a Whisper draft every 2 seconds.
    """

    def __init__(self, whisper_en: WhisperEngine, whisper_multi: WhisperEngine, sarvam: SarvamEngine | None):
        self._whisper_en = whisper_en
        self._whisper_multi = whisper_multi
        self._sarvam = sarvam

    def uses_hosted_engine(self, language: str) -> bool:
        """True when this language's captions come from Sarvam (a paid,
        per-request API) rather than a local model -- agent.py uses this to
        switch to sparse drafts plus a "…" placeholder for that speaker."""
        return language in ("hi", "hinglish") and self._sarvam is not None

    async def transcribe(self, samples: np.ndarray, sample_rate: int, language: str = "en", is_final: bool = True) -> str:
        if language in ("hi", "hinglish"):
            if self._sarvam:
                return await self._sarvam.transcribe(samples, sample_rate, language)
            return await self._whisper_multi.transcribe(samples, sample_rate)
        return await self._whisper_en.transcribe(samples, sample_rate)

    def name_for(self, language: str, is_final: bool) -> str:
        """Which backend transcribe() will actually use — for
        caption_segments.engine (record-keeping, and the Whisper-vs-Sarvam
        accuracy study), not for picking the engine itself.
        """
        return "sarvam" if self.uses_hosted_engine(language) else "faster_whisper"


class _LazyWhisper:
    """Loads the multilingual Whisper model on first use instead of at startup."""

    def __init__(self):
        self._engine = None

    async def transcribe(self, samples, sample_rate, language="hi", is_final=True):
        if self._engine is None:
            self._engine = WhisperEngine(load_multilingual_model(), "hi")
        return await self._engine.transcribe(samples, sample_rate)


def build_engine(*, whisper_en_model=None, whisper_multi_model=None) -> EngineRouter:
    # STT_ENGINE opts Hindi/Hinglish FINALS into Sarvam; it has no effect on
    # English, and no effect on drafts (see EngineRouter's docstring).
    # Mirrors this project's existing pattern of a blank/absent key quietly
    # no-op'ing rather than erroring (see GEMINI_API_KEY) -- STT_ENGINE=sarvam
    # with no key set just falls back to Whisper instead of failing to start.
    wants_sarvam = os.environ.get("STT_ENGINE", "faster_whisper") == "sarvam"
    sarvam_key = os.environ.get("SARVAM_API_KEY", "").strip()
    sarvam = SarvamEngine(sarvam_key) if (wants_sarvam and sarvam_key) else None
    if sarvam is None:
        print(
            "[engines] WARNING: Sarvam isn't configured (STT_ENGINE=sarvam plus SARVAM_API_KEY), so Hindi and "
            "Hinglish captions will use local Whisper. In the accuracy study that was ~59% word error rate on "
            "Hindi and ~82% on Hinglish, vs ~11% / ~47% with Sarvam. English is unaffected."
        )
    whisper_en = WhisperEngine(whisper_en_model or load_english_model(), "en")
    if sarvam is not None and whisper_multi_model is None:
        # Sarvam handles every Hindi/Hinglish draft and final, so the
        # multilingual model would sit unused -- load it only if a call
        # somehow needs it (it never should while Sarvam is configured),
        # saving ~0.5 GB of RAM per worker process on a small server.
        return EngineRouter(whisper_en, _LazyWhisper(), sarvam)
    # Always loaded: it's the Hindi/Hinglish fallback whenever Sarvam isn't
    # configured, and a speaker can switch language mid-call.
    whisper_multi = WhisperEngine(whisper_multi_model or load_multilingual_model(), "hi")
    return EngineRouter(whisper_en, whisper_multi, sarvam)
