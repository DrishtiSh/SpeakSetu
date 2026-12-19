import numpy as np

from .base import SttEngine


class SarvamEngine(SttEngine):
    """Hosted engine tuned for Indian languages and Hinglish.

    TODO: call Sarvam's streaming STT API with SARVAM_API_KEY, map its
    response into the same transcribe() -> str contract as WhisperEngine.
    """

    async def transcribe(self, samples: np.ndarray, sample_rate: int) -> str:
        raise NotImplementedError
