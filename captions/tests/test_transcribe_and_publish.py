import json
import time
from unittest.mock import AsyncMock, MagicMock

import numpy as np

import agent


def _engine(text="hello", name="faster_whisper"):
    engine = MagicMock()
    engine.transcribe = AsyncMock(return_value=text)
    engine.name_for = MagicMock(return_value=name)
    return engine


async def test_empty_samples_are_never_transcribed_or_published():
    engine = _engine()
    redis_client = AsyncMock()
    await agent.transcribe_and_publish(
        engine, redis_client, "room-x", "speaker-1", "seg-1",
        np.array([], dtype=np.float32), 0, 100, True, "en",
    )
    engine.transcribe.assert_not_called()
    redis_client.publish.assert_not_called()


async def test_blank_transcription_result_is_not_published():
    engine = _engine(text="")
    redis_client = AsyncMock()
    await agent.transcribe_and_publish(
        engine, redis_client, "room-x", "speaker-1", "seg-1",
        np.zeros(100, dtype=np.float32), 0, 100, True, "en",
    )
    redis_client.publish.assert_not_called()


async def test_publishes_the_expected_message_shape():
    engine = _engine(text="hello world", name="sarvam")
    redis_client = AsyncMock()
    start_ms = int(time.time() * 1000) - 2000
    end_ms = start_ms + 1500
    await agent.transcribe_and_publish(
        engine, redis_client, "room-x", "speaker-1", "seg-1",
        np.zeros(100, dtype=np.float32), start_ms, end_ms, True, "hi",
    )
    channel, raw_message = redis_client.publish.call_args[0]
    assert channel == agent.CAPTIONS_CHANNEL
    message = json.loads(raw_message)
    assert message == {
        "livekitRoom": "room-x",
        "speakerId": "speaker-1",
        "segmentId": "seg-1",
        "text": "hello world",
        "isFinal": True,
        "lang": "hi",
        "startMs": start_ms,
        "endMs": end_ms,
        "engine": "sarvam",
    }


async def test_caption_delay_is_logged(capsys):
    # The Week 8 measurement ask: a [caption_delay] line per segment, so
    # delay can be grepped out of the agent's logs afterward without
    # needing every segment's raw timing persisted to the database.
    engine = _engine(text="hi", name="faster_whisper")
    redis_client = AsyncMock()
    end_ms = int(time.time() * 1000) - 250  # segment "ended" 250ms ago
    await agent.transcribe_and_publish(
        engine, redis_client, "room-x", "speaker-1", "seg-1",
        np.zeros(100, dtype=np.float32), 0, end_ms, False, "en",
    )
    out = capsys.readouterr().out
    assert "[caption_delay]" in out
    assert "draft" in out
    assert "lang=en" in out
    assert "engine=faster_whisper" in out
    delay_ms = int(out.split("delay_ms=")[1].split()[0])
    assert 0 <= delay_ms < 5000


async def test_time_to_first_draft_is_logged_only_when_requested(capsys):
    engine = _engine(text="hi", name="faster_whisper")
    redis_client = AsyncMock()
    start_ms = int(time.time() * 1000) - 400  # segment started 400ms ago
    end_ms = start_ms + 350

    await agent.transcribe_and_publish(
        engine, redis_client, "room-x", "speaker-1", "seg-1",
        np.zeros(100, dtype=np.float32), start_ms, end_ms, False, "en",
    )
    assert "[time_to_first_draft]" not in capsys.readouterr().out

    await agent.transcribe_and_publish(
        engine, redis_client, "room-x", "speaker-1", "seg-1",
        np.zeros(100, dtype=np.float32), start_ms, end_ms, False, "en",
        is_first_draft=True,
    )
    out = capsys.readouterr().out
    assert "[time_to_first_draft]" in out
    assert "lang=en" in out
    assert "engine=faster_whisper" in out
    ms = int(out.split("ms=")[1].split()[0])
    assert 0 <= ms < 5000


async def test_placeholder_is_a_draft_that_is_never_saved_or_announced():
    # Saved transcripts and screen-reader announcements only ever use
    # finals (sockets/index.js, Call.jsx), so publishing the placeholder as
    # a draft is what keeps "…" out of both.
    redis_client = AsyncMock()
    await agent.publish_placeholder(redis_client, "room-x", "speaker-1", "seg-1", 1000, "hi")
    channel, raw_message = redis_client.publish.call_args[0]
    assert channel == agent.CAPTIONS_CHANNEL
    message = json.loads(raw_message)
    assert message["text"] == agent.PLACEHOLDER_TEXT
    assert message["isFinal"] is False
    assert message["segmentId"] == "seg-1"
    assert message["lang"] == "hi"
    assert message["engine"] == "placeholder"
