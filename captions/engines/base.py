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
    Redis). `script` ("devanagari" or "latin") is accepted for interface
    symmetry but engines are free to ignore it: script is primarily a
    client-side rendering choice (web/src/lib/transliterate.js) applied to
    whatever native-script text the engine returns, not something every
    engine needs to produce directly.
    """

    @abstractmethod
    async def transcribe(
        self, samples: np.ndarray, sample_rate: int, language: str = "en", script: str = "devanagari"
    ) -> str:
        raise NotImplementedError
