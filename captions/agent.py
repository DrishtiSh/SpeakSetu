"""Captions service: joins each LiveKit room as a hidden participant and
turns each person's audio into live captions.

Each person sends their own microphone track, so the engine always knows
who is speaking and doesn't need to separate voices (see architecture doc).

Step 1 proved the LiveKit -> Redis -> Socket.IO -> browser pipe end to end
with fake caption text. Step 2 (this file, now): Silero VAD segments each
speaker's audio on pauses, and faster-whisper (engines/whisper_engine.py)
transcribes each segment — a short draft every couple of seconds while
someone's still talking, then a final transcript once they pause, same
segment_id so the browser replaces the draft in place. `lang` stays
hardcoded "en" — language detection/switching is step 3.

Run with: python agent.py dev   (LiveKit Agents CLI; needs LIVEKIT_URL/KEY/SECRET)
"""

import asyncio
import json
import os
import time
import uuid

import numpy as np
import redis.asyncio as redis
from dotenv import load_dotenv
from livekit import rtc
from livekit.agents import JobContext, JobProcess, WorkerOptions, cli
from livekit.agents import vad as vad_module
from livekit.plugins import silero

from engines import get_engine

load_dotenv()

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")
# One fixed channel for every room, not "captions:<room>" per the architecture
# doc's original sketch — the agent only knows the LiveKit room name (not the
# app's own room id), so the room is carried inside each message instead, and
# the Node API looks up the real room id itself (see sockets/index.js).
CAPTIONS_CHANNEL = "captions"
STT_ENGINE = os.environ.get("STT_ENGINE", "faster_whisper")

# How often to re-transcribe a still-growing segment for a draft caption,
# while the speaker keeps talking. Short enough to feel live, long enough
# that repeatedly re-transcribing the growing buffer doesn't saturate the CPU.
DRAFT_INTERVAL_S = 2.0


def speaker_id_for(participant: rtc.RemoteParticipant) -> str:
    # Identities are "<userId>" or "<userId>:<tabId>" (api/src/routes/rooms.js
    # mints them for the LiveKit token) — the part before any ":" is always
    # the app's own user id, which is what the rest of the app keys on.
    return participant.identity.split(":")[0]


def frame_to_float32(frame: rtc.AudioFrame) -> np.ndarray:
    pcm16 = np.frombuffer(frame.data, dtype=np.int16)
    return pcm16.astype(np.float32) / 32768.0


def prewarm(proc: JobProcess):
    # Loaded once per worker process (not per room-join) and reused across
    # every job that process picks up — see WorkerOptions.prewarm_fnc.
    proc.userdata["vad"] = silero.VAD.load()
    proc.userdata["engine"] = get_engine(STT_ENGINE)


async def entrypoint(ctx: JobContext):
    await ctx.connect()
    redis_client = redis.from_url(REDIS_URL)
    livekit_room = ctx.room.name
    vad = ctx.proc.userdata["vad"]
    engine = ctx.proc.userdata["engine"]
    tasks: dict[str, asyncio.Task] = {}  # participant identity -> running caption task

    def start_for(participant: rtc.RemoteParticipant, track: rtc.Track):
        if participant.identity not in tasks:
            tasks[participant.identity] = asyncio.create_task(
                caption_speaker(participant, track, vad, engine, redis_client, livekit_room)
            )

    def stop_for(participant: rtc.RemoteParticipant):
        task = tasks.pop(participant.identity, None)
        if task:
            task.cancel()

    # .on() refuses an async callback directly (see EventEmitter.on), so each
    # handler here is sync and hands off to asyncio.create_task itself.
    @ctx.room.on("track_subscribed")
    def on_track_subscribed(track: rtc.Track, publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant):
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            start_for(participant, track)

    @ctx.room.on("participant_disconnected")
    def on_participant_disconnected(participant: rtc.RemoteParticipant):
        stop_for(participant)

    # ctx.connect() auto-subscribes to every track already in the room by
    # default — those subscriptions can complete before the handlers above
    # are registered, so anything already subscribed needs a manual check too.
    for participant in ctx.room.remote_participants.values():
        for publication in participant.track_publications.values():
            if publication.kind == rtc.TrackKind.KIND_AUDIO and publication.subscribed:
                start_for(participant, publication.track)


async def caption_speaker(
    participant: rtc.RemoteParticipant,
    track: rtc.Track,
    vad: vad_module.VAD,
    engine,
    redis_client,
    livekit_room: str,
):
    speaker_id = speaker_id_for(participant)
    audio_stream = rtc.AudioStream(track=track, sample_rate=16000, num_channels=1)
    vad_stream = vad.stream()

    async def feed_audio():
        async for event in audio_stream:
            vad_stream.push_frame(event.frame)

    feed_task = asyncio.create_task(feed_audio())

    segment_id = None
    start_ms = 0
    draft_chunks: list[np.ndarray] = []
    last_draft_at = 0.0
    draft_task: asyncio.Task | None = None

    try:
        async for event in vad_stream:
            if event.type == vad_module.VADEventType.START_OF_SPEECH:
                segment_id = str(uuid.uuid4())
                start_ms = int(time.time() * 1000)
                draft_chunks = [frame_to_float32(f) for f in event.frames]
                last_draft_at = time.time()

            elif event.type == vad_module.VADEventType.INFERENCE_DONE:
                if not segment_id or not event.speaking:
                    continue
                draft_chunks.extend(frame_to_float32(f) for f in event.frames)
                now = time.time()
                if now - last_draft_at < DRAFT_INTERVAL_S:
                    continue
                if draft_task and not draft_task.done():
                    continue  # previous draft still transcribing; skip this tick
                last_draft_at = now
                samples = np.concatenate(draft_chunks)
                draft_task = asyncio.create_task(
                    transcribe_and_publish(
                        engine, redis_client, livekit_room, speaker_id,
                        segment_id, samples, start_ms, int(now * 1000), False,
                    )
                )

            elif event.type == vad_module.VADEventType.END_OF_SPEECH:
                if segment_id:
                    if draft_task and not draft_task.done():
                        # Let the in-flight draft land first so the final
                        # (complete) text isn't overwritten by a slower,
                        # now-stale draft call finishing after it.
                        await draft_task
                    samples = frame_to_float32(event.frames[0])
                    end_ms = int(time.time() * 1000)
                    await transcribe_and_publish(
                        engine, redis_client, livekit_room, speaker_id,
                        segment_id, samples, start_ms, end_ms, True,
                    )
                segment_id = None
                draft_chunks = []
                draft_task = None
    except asyncio.CancelledError:
        pass
    finally:
        feed_task.cancel()
        if draft_task:
            draft_task.cancel()
        await vad_stream.aclose()
        await audio_stream.aclose()


async def transcribe_and_publish(engine, redis_client, livekit_room, speaker_id, segment_id, samples, start_ms, end_ms, is_final):
    if samples.size == 0:
        return
    text = await engine.transcribe(samples, 16000)
    if not text:
        return
    await publish(redis_client, livekit_room, speaker_id, segment_id, text, is_final, start_ms, end_ms)


async def publish(redis_client, livekit_room, speaker_id, segment_id, text, is_final, start_ms, end_ms):
    message = {
        "livekitRoom": livekit_room,
        "speakerId": speaker_id,
        "segmentId": segment_id,
        "text": text,
        "isFinal": is_final,
        "lang": "en",
        "startMs": start_ms,
        "endMs": end_ms,
        "engine": STT_ENGINE,
    }
    await redis_client.publish(CAPTIONS_CHANNEL, json.dumps(message))


if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint, prewarm_fnc=prewarm))
