from abc import ABC, abstractmethod

import numpy as np


class SttEngine(ABC):
    """Common interface so faster-whisper and Sarvam are interchangeable.

    An engine transcribes one speaker's buffered audio segment (16kHz mono
    float32 PCM, range [-1, 1]) and returns the text. agent.py owns voice
    activity detection and segment timing (start/end, draft vs. final) —
    an engine only turns samples into text.

    `language` is "en", "hi" or "hinglish" (see api/src/lib/languages.js —
    the same three values, chosen per speaker and relayed here through
    Redis). `is_final` tells EngineRouter (the only caller most engines need
    to worry about) whether this is a draft or the final transcript for a
    segment — Sarvam is a paid REST call per request, so it's only ever used
    for finals; drafts always stay on the local Whisper model.
    """

    @abstractmethod
    async def transcribe(self, samples: np.ndarray, sample_rate: int, language: str = "en", is_final: bool = True) -> str:
        raise NotImplementedError
