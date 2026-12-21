import io
import wave

import numpy as np
import pytest

from engines.sarvam_engine import SarvamEngine, _wav_bytes


def test_wav_bytes_round_trips_pcm16():
    samples = np.array([0.0, 0.5, -0.5, 1.0, -1.0], dtype=np.float32)
    wav_bytes = _wav_bytes(samples, 16000)
    with wave.open(io.BytesIO(wav_bytes), "rb") as w:
        assert w.getnchannels() == 1
        assert w.getsampwidth() == 2
        assert w.getframerate() == 16000
        frames = w.readframes(w.getnframes())
    decoded = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    assert decoded == pytest.approx(samples, abs=1e-4)


def test_wav_bytes_clips_out_of_range_samples():
    # Values beyond [-1, 1] shouldn't be allowed to wrap around int16's
    # range (which would turn a loud clipped sample into noise of the
    # opposite sign) -- they should just clamp to the loudest representable
    # sample instead.
    samples = np.array([2.0, -2.0], dtype=np.float32)
    wav_bytes = _wav_bytes(samples, 16000)
    with wave.open(io.BytesIO(wav_bytes), "rb") as w:
        frames = w.readframes(w.getnframes())
    decoded = np.frombuffer(frames, dtype=np.int16)
    assert decoded[0] == 32767
    assert decoded[1] == -32768


class FakeFormData:
    def __init__(self):
        self.fields = {}

    def add_field(self, name, value, filename=None, content_type=None):
        self.fields[name] = value


class FakeResponse:
    def __init__(self, status, body):
        self.status = status
        self._body = body

    async def json(self, content_type=None):
        return self._body

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class FakeSession:
    closed = False

    def __init__(self, transcript="ok"):
        self.post_calls = []
        self._transcript = transcript

    def post(self, url, data, headers, timeout):
        self.post_calls.append({"url": url, "form": data, "headers": headers})
        return FakeResponse(200, {"transcript": self._transcript})


@pytest.fixture(autouse=True)
def fake_form_data(monkeypatch):
    import engines.sarvam_engine as sarvam_module

    monkeypatch.setattr(sarvam_module.aiohttp, "FormData", FakeFormData)


async def test_transcribe_picks_codemix_mode_for_hinglish():
    engine = SarvamEngine("fake-key")
    engine._session = FakeSession()
    await engine.transcribe(np.zeros(16000, dtype=np.float32), 16000, language="hinglish")
    assert engine._session.post_calls[0]["form"].fields["mode"] == "codemix"


async def test_transcribe_picks_transcribe_mode_for_hindi():
    engine = SarvamEngine("fake-key")
    engine._session = FakeSession()
    await engine.transcribe(np.zeros(16000, dtype=np.float32), 16000, language="hi")
    assert engine._session.post_calls[0]["form"].fields["mode"] == "transcribe"


async def test_transcribe_returns_empty_string_for_empty_samples():
    engine = SarvamEngine("fake-key")
    result = await engine.transcribe(np.array([], dtype=np.float32), 16000, language="hi")
    assert result == ""


async def test_transcribe_chunks_audio_over_the_30s_limit():
    # The real API hard-rejects anything over 30s in one request -- a long
    # final (VAD only fires end-of-speech on a pause) has to be split, with
    # each piece's text stitched back together.
    engine = SarvamEngine("fake-key")
    engine._session = FakeSession(transcript="part")
    sample_rate = 16000
    long_samples = np.zeros(int(31.9 * sample_rate), dtype=np.float32)
    result = await engine.transcribe(long_samples, sample_rate, language="hi")
    assert len(engine._session.post_calls) == 2
    assert result == "part part"


async def test_transcribe_returns_empty_string_on_non_200():
    engine = SarvamEngine("fake-key")

    class ErrorSession(FakeSession):
        def post(self, url, data, headers, timeout):
            self.post_calls.append({"url": url})
            return FakeResponse(403, {"error": {"message": "bad key", "code": "invalid_api_key_error"}})

    engine._session = ErrorSession()
    result = await engine.transcribe(np.zeros(16000, dtype=np.float32), 16000, language="hi")
    assert result == ""


async def test_session_is_created_once_and_reused():
    engine = SarvamEngine("fake-key")
    first = await engine._get_session()
    second = await engine._get_session()
    try:
        assert first is second
    finally:
        await first.close()
