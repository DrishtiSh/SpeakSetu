from .base import SttEngine
from .whisper_engine import WhisperEngine
from .sarvam_engine import SarvamEngine


def get_engine(name: str) -> SttEngine:
    if name == "faster_whisper":
        return WhisperEngine()
    if name == "sarvam":
        return SarvamEngine()
    raise ValueError(f"unknown STT_ENGINE: {name}")
