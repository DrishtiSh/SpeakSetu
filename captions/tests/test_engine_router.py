import numpy as np

from engines import EngineRouter, build_engine


class FakeEngine:
    def __init__(self, text="text"):
        self.text = text
        self.calls = 0

    async def transcribe(self, samples, sample_rate):
        self.calls += 1
        return self.text


async def test_english_always_uses_whisper_en():
    whisper_en = FakeEngine("english text")
    whisper_multi = FakeEngine()
    sarvam_calls = []
    router = EngineRouter(whisper_en, whisper_multi, None)
    result = await router.transcribe(np.zeros(10, dtype=np.float32), 16000, language="en", is_final=True)
    assert result == "english text"
    assert whisper_en.calls == 1
    assert whisper_multi.calls == 0


async def test_hindi_draft_uses_sarvam_when_configured():
    # Local Whisper `small` measured ~59% WER on Hindi in the accuracy study,
    # so Hindi drafts no longer come from it when Sarvam is available --
    # agent.py rate-limits how often drafts are requested instead.
    whisper_en = FakeEngine()
    whisper_multi = FakeEngine("draft text")

    class FakeSarvam:
        def __init__(self):
            self.calls = 0

        async def transcribe(self, samples, sample_rate, language):
            self.calls += 1
            return "sarvam text"

    sarvam = FakeSarvam()
    router = EngineRouter(whisper_en, whisper_multi, sarvam)
    result = await router.transcribe(np.zeros(10, dtype=np.float32), 16000, language="hi", is_final=False)
    assert result == "sarvam text"
    assert sarvam.calls == 1
    assert whisper_multi.calls == 0


async def test_hindi_draft_falls_back_to_whisper_multi_without_sarvam():
    whisper_multi = FakeEngine("draft text")
    router = EngineRouter(FakeEngine(), whisper_multi, None)
    result = await router.transcribe(np.zeros(10, dtype=np.float32), 16000, language="hi", is_final=False)
    assert result == "draft text"
    assert whisper_multi.calls == 1


def test_uses_hosted_engine_only_for_hindi_and_hinglish_with_sarvam():
    with_sarvam = EngineRouter(FakeEngine(), FakeEngine(), FakeEngine())
    assert with_sarvam.uses_hosted_engine("hi")
    assert with_sarvam.uses_hosted_engine("hinglish")
    assert not with_sarvam.uses_hosted_engine("en")

    without_sarvam = EngineRouter(FakeEngine(), FakeEngine(), None)
    assert not without_sarvam.uses_hosted_engine("hi")
    assert not without_sarvam.uses_hosted_engine("hinglish")


async def test_hindi_final_uses_sarvam_when_configured():
    whisper_en = FakeEngine()
    whisper_multi = FakeEngine()

    class FakeSarvam:
        def __init__(self):
            self.calls = 0

        async def transcribe(self, samples, sample_rate, language):
            self.calls += 1
            return "sarvam text"

    sarvam = FakeSarvam()
    router = EngineRouter(whisper_en, whisper_multi, sarvam)
    result = await router.transcribe(np.zeros(10, dtype=np.float32), 16000, language="hi", is_final=True)
    assert result == "sarvam text"
    assert sarvam.calls == 1
    assert whisper_multi.calls == 0


async def test_hindi_final_falls_back_to_whisper_multi_without_sarvam():
    whisper_en = FakeEngine()
    whisper_multi = FakeEngine("fallback text")
    router = EngineRouter(whisper_en, whisper_multi, None)
    result = await router.transcribe(np.zeros(10, dtype=np.float32), 16000, language="hi", is_final=True)
    assert result == "fallback text"
    assert whisper_multi.calls == 1


async def test_hinglish_routes_like_hindi():
    whisper_en = FakeEngine()
    whisper_multi = FakeEngine("multi text")
    router = EngineRouter(whisper_en, whisper_multi, None)
    result = await router.transcribe(np.zeros(10, dtype=np.float32), 16000, language="hinglish", is_final=True)
    assert result == "multi text"
    assert whisper_multi.calls == 1
    assert whisper_en.calls == 0


def test_name_for_matches_what_transcribe_would_actually_use():
    router_with_sarvam = EngineRouter(FakeEngine(), FakeEngine(), FakeEngine())
    assert router_with_sarvam.name_for("en", True) == "faster_whisper"
    assert router_with_sarvam.name_for("hi", False) == "sarvam"  # drafts too, now (see EngineRouter docstring)
    assert router_with_sarvam.name_for("hi", True) == "sarvam"
    assert router_with_sarvam.name_for("hinglish", True) == "sarvam"

    router_without_sarvam = EngineRouter(FakeEngine(), FakeEngine(), None)
    assert router_without_sarvam.name_for("hi", True) == "faster_whisper"


def test_build_engine_skips_sarvam_without_api_key(monkeypatch):
    monkeypatch.setenv("STT_ENGINE", "sarvam")
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    router = build_engine(whisper_en_model=object(), whisper_multi_model=object())
    assert router._sarvam is None


def test_build_engine_configures_sarvam_with_key(monkeypatch):
    monkeypatch.setenv("STT_ENGINE", "sarvam")
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    router = build_engine(whisper_en_model=object(), whisper_multi_model=object())
    assert router._sarvam is not None


def test_build_engine_defaults_to_no_sarvam(monkeypatch):
    monkeypatch.delenv("STT_ENGINE", raising=False)
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    router = build_engine(whisper_en_model=object(), whisper_multi_model=object())
    assert router._sarvam is None
