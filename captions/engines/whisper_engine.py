from .base import SttEngine


class WhisperEngine(SttEngine):
    """Self-hosted faster-whisper. Runs locally, free, not built for streaming audio.

    TODO (Milestone: English captions):
      - load a faster_whisper.WhisperModel (int8, small/base) once at startup
      - cut audio at pauses using Silero VAD, run short overlapping windows for
        draft text, finalize on segment end
    """

    async def process(self, audio_frames):
        raise NotImplementedError
