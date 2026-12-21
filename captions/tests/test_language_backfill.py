import asyncio
import json
import os

import pytest
import pytest_asyncio
import redis.asyncio as redis_lib

import agent

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")


@pytest_asyncio.fixture
async def redis_client():
    client = redis_lib.from_url(REDIS_URL)
    try:
        await client.ping()
    except Exception:
        pytest.skip(f"Redis not reachable at {REDIS_URL}")
    yield client
    await client.aclose()


async def test_load_initial_languages_reads_the_hash_snapshot(redis_client):
    room = f"pytest-room-{os.getpid()}"
    key = f"{agent.CAPTION_LANGUAGE_HASH_PREFIX}{room}"
    await redis_client.delete(key)
    await redis_client.hset(key, "user-1", json.dumps({"language": "hi"}))
    try:
        result = await agent.load_initial_languages(redis_client, room)
        assert result == {"user-1": "hi"}
    finally:
        await redis_client.delete(key)


async def test_load_initial_languages_defaults_an_unrecognized_language_to_english(redis_client):
    room = f"pytest-room-invalid-{os.getpid()}"
    key = f"{agent.CAPTION_LANGUAGE_HASH_PREFIX}{room}"
    await redis_client.delete(key)
    await redis_client.hset(key, "user-1", json.dumps({"language": "klingon"}))
    try:
        result = await agent.load_initial_languages(redis_client, room)
        assert result == {"user-1": "en"}
    finally:
        await redis_client.delete(key)


async def test_load_initial_languages_ignores_rooms_with_no_hash(redis_client):
    room = f"pytest-room-empty-{os.getpid()}"
    result = await agent.load_initial_languages(redis_client, room)
    assert result == {}


async def test_listen_for_language_updates_backfills_then_streams_live_updates(redis_client):
    # Reproduces the ordering this function's own docstring explains:
    # subscribe first, THEN read the hash snapshot -- here we only check
    # the externally-visible result (both the pre-existing hash value and
    # a later live publish end up in speaker_languages), not the internal
    # ordering itself.
    room = f"pytest-room-live-{os.getpid()}"
    key = f"{agent.CAPTION_LANGUAGE_HASH_PREFIX}{room}"
    await redis_client.delete(key)
    await redis_client.hset(key, "user-1", json.dumps({"language": "hi"}))

    speaker_languages = {}
    task = asyncio.create_task(agent.listen_for_language_updates(redis_client, room, speaker_languages))
    try:
        for _ in range(50):
            if "user-1" in speaker_languages:
                break
            await asyncio.sleep(0.05)
        assert speaker_languages.get("user-1") == "hi"

        pub_client = redis_lib.from_url(REDIS_URL)
        await pub_client.publish(
            agent.CAPTION_LANGUAGE_CHANNEL,
            json.dumps({"livekitRoom": room, "speakerId": "user-2", "language": "hinglish"}),
        )
        await pub_client.aclose()

        for _ in range(50):
            if "user-2" in speaker_languages:
                break
            await asyncio.sleep(0.05)
        assert speaker_languages.get("user-2") == "hinglish"
    finally:
        task.cancel()
        await task
        await redis_client.delete(key)


async def test_listen_for_language_updates_ignores_other_rooms_publishes(redis_client):
    room = f"pytest-room-scoped-{os.getpid()}"
    other_room = f"pytest-room-other-{os.getpid()}"
    speaker_languages = {}
    task = asyncio.create_task(agent.listen_for_language_updates(redis_client, room, speaker_languages))
    try:
        await asyncio.sleep(0.1)  # let the subscribe land before publishing
        pub_client = redis_lib.from_url(REDIS_URL)
        await pub_client.publish(
            agent.CAPTION_LANGUAGE_CHANNEL,
            json.dumps({"livekitRoom": other_room, "speakerId": "user-3", "language": "hi"}),
        )
        await pub_client.aclose()
        await asyncio.sleep(0.2)
        assert "user-3" not in speaker_languages
    finally:
        task.cancel()
        await task
