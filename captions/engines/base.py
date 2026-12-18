from abc import ABC, abstractmethod


class SttEngine(ABC):
    """Common interface so faster-whisper and Sarvam are interchangeable.

    An engine takes audio frames for one speaker's track and yields caption
    events shaped like the architecture doc's Redis payload:
    { segment_id, text, is_final, lang, start_ms, end_ms }.
    """

    @abstractmethod
    async def process(self, audio_frames):
        # TODO: implement per engine.
        raise NotImplementedError
