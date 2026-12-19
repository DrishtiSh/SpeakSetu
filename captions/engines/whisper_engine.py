import asyncio
import os

import numpy as np
from faster_whisper import WhisperModel

from .base import SttEngine

# English-only variant: faster and more accurate than the multilingual model
# at the same size, since this engine isn't asked to language-detect (step 3
# will add a Hindi/Hinglish-aware engine choice per speaker; this one stays
# English-only).
MODEL_SIZE = os.environ.get("WHISPER_MODEL_SIZE", "base.en")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")


def load_model() -> WhisperModel:
    """Loads the model once per worker process — see agent.py's prewarm_fnc."""
    return WhisperModel(MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)


class WhisperEngine(SttEngine):
    """Self-hosted faster-whisper. Runs locally, free, batch (not streaming)."""

    def __init__(self, model: WhisperModel):
        self._model = model

    async def transcribe(self, samples: np.ndarray, sample_rate: int) -> str:
        # ctranslate2's inference call is blocking C++ code that releases the
        # GIL, so running it in the default executor keeps the agent's event
        # loop free for other speakers' audio and VAD processing meanwhile.
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(None, self._transcribe_sync, samples, sample_rate)

    def _transcribe_sync(self, samples: np.ndarray, sample_rate: int) -> str:
        segments, _ = self._model.transcribe(
            samples,
            language="en",
            vad_filter=False,  # agent.py already segments on Silero VAD
            condition_on_previous_text=False,  # each segment is transcribed fresh/independently
        )
        return " ".join(segment.text.strip() for segment in segments).strip()
