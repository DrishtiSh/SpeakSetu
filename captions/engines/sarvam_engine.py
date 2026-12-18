from .base import SttEngine


class SarvamEngine(SttEngine):
    """Hosted engine tuned for Indian languages and Hinglish.

    TODO: call Sarvam's streaming STT API with SARVAM_API_KEY, map its
    response into the same { segment_id, text, is_final, lang, start_ms,
    end_ms } shape as WhisperEngine.
    """

    async def process(self, audio_frames):
        raise NotImplementedError
