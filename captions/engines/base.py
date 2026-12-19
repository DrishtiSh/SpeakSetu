from abc import ABC, abstractmethod

import numpy as np


class SttEngine(ABC):
    """Common interface so faster-whisper and Sarvam are interchangeable.

    An engine transcribes one speaker's buffered audio segment (16kHz mono
    float32 PCM, range [-1, 1]) and returns the text. agent.py owns voice
    activity detection and segment timing (start/end, draft vs. final) —
    an engine only turns samples into text.
    """

    @abstractmethod
    async def transcribe(self, samples: np.ndarray, sample_rate: int) -> str:
        raise NotImplementedError
