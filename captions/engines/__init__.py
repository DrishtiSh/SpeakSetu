from .base import SttEngine
from .whisper_engine import WhisperEngine, load_model as load_whisper_model
from .sarvam_engine import SarvamEngine


def get_engine(name: str, *, whisper_model=None) -> SttEngine:
    if name == "faster_whisper":
        return WhisperEngine(whisper_model or load_whisper_model())
    if name == "sarvam":
        return SarvamEngine()
    raise ValueError(f"unknown STT_ENGINE: {name}")
