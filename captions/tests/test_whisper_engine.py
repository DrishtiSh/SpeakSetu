import numpy as np

from engines.whisper_engine import WhisperEngine


class FakeSegment:
    def __init__(self, text):
        self.text = text


class FakeModel:
    def __init__(self, segments):
        self._segments = segments
        self.calls = []

    def transcribe(self, samples, language, vad_filter, condition_on_previous_text):
        self.calls.append({"language": language, "vad_filter": vad_filter, "condition_on_previous_text": condition_on_previous_text})
        return self._segments, None


async def test_hinglish_maps_to_hi_at_construction():
    model = FakeModel([FakeSegment("ok")])
    engine = WhisperEngine(model, "hinglish")
    assert engine._language == "hi"
    await engine.transcribe(np.zeros(1600, dtype=np.float32), 16000)
    assert model.calls[0]["language"] == "hi"


async def test_language_is_fixed_at_construction_not_per_call():
    # The per-call `language` argument is accepted only for SttEngine
    # interface symmetry -- a WhisperEngine instance always transcribes as
    # whatever it was constructed with, regardless of what's passed in.
    model = FakeModel([FakeSegment("hello")])
    engine = WhisperEngine(model, "en")
    await engine.transcribe(np.zeros(1600, dtype=np.float32), 16000, language="hi", is_final=False)
    assert model.calls[0]["language"] == "en"


async def test_multiple_segments_are_joined_with_spaces():
    model = FakeModel([FakeSegment("hello"), FakeSegment("world")])
    engine = WhisperEngine(model, "en")
    text = await engine.transcribe(np.zeros(1600, dtype=np.float32), 16000)
    assert text == "hello world"


async def test_vad_filter_disabled_and_no_context_carried_between_segments():
    # agent.py already segments on Silero VAD and treats each draft/final
    # as an independent call -- faster-whisper's own VAD and its
    # previous-text conditioning would both be redundant or actively wrong
    # here (e.g. a draft "hearing" words from an unrelated earlier segment).
    model = FakeModel([FakeSegment("x")])
    engine = WhisperEngine(model, "en")
    await engine.transcribe(np.zeros(1600, dtype=np.float32), 16000)
    assert model.calls[0]["vad_filter"] is False
    assert model.calls[0]["condition_on_previous_text"] is False
