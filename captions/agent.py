"""Captions service: joins each LiveKit room as a hidden participant and
turns each person's audio into live captions.

Each person sends their own microphone track, so the engine always knows
who is speaking and doesn't need to separate voices (see architecture doc).

Step 1 proved the LiveKit -> Redis -> Socket.IO -> browser pipe end to end
with fake caption text. Step 2: Silero VAD segments each speaker's audio on
pauses, and an STT engine (engines/) transcribes each segment — a short
draft every couple of seconds while someone's still talking, then a final
transcript once they pause, same segment_id so the browser replaces the
draft in place. Step 3 (this file, now): each speaker's own chosen language
("en" / "hi" / "hinglish", set on the Account page or the in-call caption-
settings panel) is relayed here over Redis by sockets/index.js's
set_language handler -- both a caption_lang:<livekitRoom> hash (read once on
startup via HGETALL, below, so a language choice survives this agent not
listening yet when the first person joins, or forgetting everyone across
its own empty-room-timeout restart) and a live caption_languages channel
publish for a change picked mid-call. engines/__init__.py's EngineRouter
then uses that, plus whether a given segment is a draft or a final, to pick
base.en Whisper (English), the multilingual Whisper model (Hindi/Hinglish
drafts always, and Hindi/Hinglish finals with no Sarvam key configured), or
Sarvam (Hindi/Hinglish finals only, when SARVAM_API_KEY and STT_ENGINE=sarvam
are set -- never drafts, which would mean a paid API call every ~2s).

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

from engines import build_engine

load_dotenv()

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")
# One fixed channel for every room, not "captions:<room>" per the architecture
# doc's original sketch — the agent only knows the LiveKit room name (not the
# app's own room id), so the room is carried inside each message instead, and
# the Node API looks up the real room id itself (see sockets/index.js).
CAPTIONS_CHANNEL = "captions"
# The reverse direction: sockets/index.js's set_language handler publishes
# here whenever a speaker picks/changes their language mid-call, and also
# writes a caption_lang:<livekitRoom> hash (below) that survives this agent
# not listening yet; see listen_for_language_updates.
CAPTION_LANGUAGE_CHANNEL = "caption_languages"
CAPTION_LANGUAGE_HASH_PREFIX = "caption_lang:"
VALID_SPEAKER_LANGUAGES = {"en", "hi", "hinglish"}
DEFAULT_SPEAKER_LANGUAGE = "en"

SAMPLE_RATE = 16000

# How often to re-transcribe a still-growing segment for a draft caption,
# while the speaker keeps talking. Short enough to feel live, long enough
# that repeatedly re-transcribing the growing buffer doesn't saturate the CPU.
DRAFT_INTERVAL_S = 2.0
# Drafts only re-transcribe the tail of a long segment — re-transcribing the
# whole growing clip every tick gets slower the longer someone talks, and
# with multiple speakers sharing one CPU Whisper model per room, that delay
# compounds until captions fall behind.
DRAFT_WINDOW_SAMPLES = 10 * SAMPLE_RATE

# Speakers whose captions come from Sarvam (Hindi/Hinglish with a key set --
# see EngineRouter.uses_hosted_engine) get a different draft pattern, since
# every Sarvam call is a paid request:
#   - a "…" placeholder the moment they start talking, so viewers can see
#     who's speaking without a garbled local-model guess first;
#   - a real Sarvam draft only once they've been talking for
#     SARVAM_DRAFT_INTERVAL_S (and every that-many seconds after), so a long
#     sentence still shows words before the pause; short phrases just get
#     the final. Set SARVAM_DRAFT_INTERVAL_S=0 for finals only -- the
#     placeholder is then refreshed instead, so it doesn't time out on
#     screen during a long sentence.
SARVAM_DRAFT_INTERVAL_S = float(os.environ.get("SARVAM_DRAFT_INTERVAL_S", "4"))
# Sarvam's REST API takes at most 30 s per request -- a draft only needs the
# recent words anyway, since the caption box shows the newest lines.
HOSTED_DRAFT_WINDOW_SAMPLES = 25 * SAMPLE_RATE
PLACEHOLDER_TEXT = "…"
# The browser clears a speaker's caption 5 s after their last update.
PLACEHOLDER_REFRESH_S = 3.0

# How long to wait, once the room looks empty, before actually leaving.
# LiveKit doesn't send this agent back into a room that still exists, so if
# the one remaining person's reload/reconnect looks (briefly) like an empty
# room, leaving immediately would silence captions for the rest of the call.
EMPTY_ROOM_GRACE_S = 30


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
    proc.userdata["engine"] = build_engine()


class FinalInProgressCounter:
    """How many finals are transcribing right now, across every speaker in
    a room. A plain asyncio.Event can't represent "more than one" — if two
    speakers both finish speaking at nearly the same moment, the first
    final's `decrement` (previously Event.clear()) would wrongly report the
    shared Whisper model as free while the second final is still using it.
    """

    def __init__(self):
        self._count = 0

    def is_set(self) -> bool:
        return self._count > 0

    def increment(self):
        self._count += 1

    def decrement(self):
        self._count = max(0, self._count - 1)


def is_microphone(publication: rtc.TrackPublication) -> bool:
    # Rejects screen-share audio (and anything else non-mic) — without this, a
    # screen share's audio track can win the race to be captioned instead of
    # the person's actual voice, if it happens to get subscribed first.
    return publication.kind == rtc.TrackKind.KIND_AUDIO and publication.source == rtc.TrackSource.SOURCE_MICROPHONE


async def entrypoint(ctx: JobContext):
    await ctx.connect()
    redis_client = redis.from_url(REDIS_URL)
    livekit_room = ctx.room.name
    vad = ctx.proc.userdata["vad"]
    engine = ctx.proc.userdata["engine"]
    tasks: dict[str, asyncio.Task] = {}  # participant identity -> running caption task
    # Shared by every speaker task in this room: the room's Whisper model is
    # one CPU resource, so while a final (the version that gets saved) is
    # transcribing, no speaker's draft competes with it for that model.
    # A counter, not a plain asyncio.Event — two speakers can finish at the
    # same moment, and a bare Event's clear() from whichever final finishes
    # first would wrongly tell everyone else the model is free while the
    # second final is still using it.
    final_in_progress = FinalInProgressCounter()
    shutdown_task: asyncio.Task | None = None
    # participant identity -> language ("en"/"hi"/"hinglish"), kept current
    # by listen_for_language_updates below. Read fresh by caption_speaker on
    # every segment, so a language change picked mid-call applies to that
    # speaker's very next draft/final rather than needing a rejoin.
    speaker_languages: dict[str, str] = {}
    language_listener_task = asyncio.create_task(
        listen_for_language_updates(redis_client, livekit_room, speaker_languages)
    )

    def cancel_pending_shutdown():
        nonlocal shutdown_task
        if shutdown_task and not shutdown_task.done():
            shutdown_task.cancel()
        shutdown_task = None

    async def shutdown_after_grace():
        try:
            await asyncio.sleep(EMPTY_ROOM_GRACE_S)
            ctx.shutdown(reason="all participants left")
        except asyncio.CancelledError:
            pass  # someone (re)joined before the grace period elapsed

    def schedule_shutdown_if_empty():
        nonlocal shutdown_task
        if not ctx.room.remote_participants:
            # Without this, two participants disconnecting close together
            # would each start their own grace-period timer, and only the
            # second's cancellation (on a reconnect) would actually matter.
            cancel_pending_shutdown()
            shutdown_task = asyncio.create_task(shutdown_after_grace())

    def start_for(participant: rtc.RemoteParticipant, track: rtc.Track):
        if participant.identity not in tasks:
            tasks[participant.identity] = asyncio.create_task(
                caption_speaker(
                    participant, track, vad, engine, redis_client, livekit_room, final_in_progress, speaker_languages
                )
            )

    def stop_for(participant: rtc.RemoteParticipant):
        task = tasks.pop(participant.identity, None)
        if task:
            task.cancel()

    # .on() refuses an async callback directly (see EventEmitter.on), so each
    # handler here is sync and hands off to asyncio.create_task itself.
    @ctx.room.on("track_subscribed")
    def on_track_subscribed(track: rtc.Track, publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant):
        if is_microphone(publication):
            start_for(participant, track)

    @ctx.room.on("track_unsubscribed")
    def on_track_unsubscribed(track: rtc.Track, publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant):
        # A mic swap unpublishes the old track and republishes a new one under
        # the same participant identity. Without this, the old task keeps
        # running against its now-dead track, and start_for refuses the new
        # track because that identity already "has" a task.
        if is_microphone(publication):
            stop_for(participant)

    @ctx.room.on("participant_connected")
    def on_participant_connected(_participant: rtc.RemoteParticipant):
        # The room briefly looked empty (e.g. the last remaining person
        # reloading) and might have a shutdown pending from that — someone's
        # here now, so don't leave after all.
        cancel_pending_shutdown()

    @ctx.room.on("participant_disconnected")
    def on_participant_disconnected(participant: rtc.RemoteParticipant):
        stop_for(participant)
        # Being a hidden participant, this agent doesn't make the room
        # "non-empty" to itself — but it does to LiveKit, whose own
        # empty-room timeout (and so the room_finished webhook) never fires
        # while this agent stays connected. Once every real participant has
        # left, there's nothing left to caption — but wait out a short grace
        # period first: LiveKit doesn't send this agent back into a room
        # that still exists, so leaving immediately on what's actually just
        # the last person's reload/reconnect would silence captions for the
        # rest of the call.
        schedule_shutdown_if_empty()

    # ctx.connect() auto-subscribes to every track already in the room by
    # default — those subscriptions can complete before the handlers above
    # are registered, so anything already subscribed needs a manual check too.
    for participant in ctx.room.remote_participants.values():
        for publication in participant.track_publications.values():
            if is_microphone(publication) and publication.subscribed:
                start_for(participant, publication.track)


def _redis_str(value) -> str:
    return value.decode() if isinstance(value, bytes) else value


async def load_initial_languages(redis_client, livekit_room: str) -> dict[str, str]:
    """One-time snapshot of caption_lang:<livekitRoom>, the hash
    sockets/index.js's set_language handler writes before it ever
    publishes. Called from listen_for_language_updates right after it
    subscribes (not instead of subscribing) — see that function's docstring
    for why this ordering means nothing published in between is missed.
    """
    raw = await redis_client.hgetall(f"{CAPTION_LANGUAGE_HASH_PREFIX}{livekit_room}")
    languages: dict[str, str] = {}
    for speaker_id, value in raw.items():
        try:
            payload = json.loads(value)
        except (TypeError, ValueError):
            continue
        language = payload.get("language")
        languages[_redis_str(speaker_id)] = language if language in VALID_SPEAKER_LANGUAGES else DEFAULT_SPEAKER_LANGUAGE
    return languages


async def listen_for_language_updates(redis_client, livekit_room: str, speaker_languages: dict):
    """Keeps speaker_languages (shared with every caption_speaker task in
    this room) in sync with whatever each person last picked. Two sources,
    both written by sockets/index.js's set_language handler: a live publish
    on CAPTION_LANGUAGE_CHANNEL for a change picked mid-call, and the
    caption_lang:<livekitRoom> hash, read once via load_initial_languages
    right after subscribing below.

    Pub/sub alone would lose the very first speaker's choice: LiveKit only
    starts this agent once someone actually joins, which is after their
    browser already sent set_language, so nothing is listening yet to catch
    it — and the same forgetting happens after this agent's own empty-room
    shutdown and restart. Subscribing before reading the hash snapshot means
    anything published in the small gap between those two calls still
    reaches us, either via the live stream or (redundantly, harmlessly) via
    the snapshot — never via neither.
    """
    pubsub = redis_client.pubsub()
    await pubsub.subscribe(CAPTION_LANGUAGE_CHANNEL)
    speaker_languages.update(await load_initial_languages(redis_client, livekit_room))
    try:
        async for message in pubsub.listen():
            if message["type"] != "message":
                continue
            try:
                payload = json.loads(message["data"])
            except (TypeError, ValueError):
                continue
            if payload.get("livekitRoom") != livekit_room or not payload.get("speakerId"):
                continue
            language = payload.get("language")
            speaker_languages[payload["speakerId"]] = language if language in VALID_SPEAKER_LANGUAGES else DEFAULT_SPEAKER_LANGUAGE
    except asyncio.CancelledError:
        pass
    finally:
        await pubsub.unsubscribe(CAPTION_LANGUAGE_CHANNEL)
        await pubsub.aclose()


async def caption_speaker(
    participant: rtc.RemoteParticipant,
    track: rtc.Track,
    vad: vad_module.VAD,
    engine,
    redis_client,
    livekit_room: str,
    final_in_progress: FinalInProgressCounter,
    speaker_languages: dict,
):
    speaker_id = speaker_id_for(participant)
    audio_stream = rtc.AudioStream(track=track, sample_rate=SAMPLE_RATE, num_channels=1)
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
    first_draft_sent = False
    last_placeholder_at = 0.0

    # Mirrors draft_chunks but is never truncated to the trailing window —
    # draft_chunks gets collapsed to DRAFT_WINDOW_SAMPLES every time a draft
    # actually fires, so past that point it no longer holds this segment's
    # full audio. Kept only for the CancelledError cleanup below, so a
    # disconnect mid-sentence can still transcribe everything said so far,
    # not just the last 10 seconds of it.
    full_chunks: list[np.ndarray] = []

    async def run_final(samples, end_ms):
        # Exclusive across every speaker in this room (see final_in_progress
        # above) — a final matters more than any draft, so drafts yield to it
        # rather than competing for the same CPU model at the same time.
        final_in_progress.increment()
        try:
            language = speaker_languages.get(speaker_id, DEFAULT_SPEAKER_LANGUAGE)
            await transcribe_and_publish(
                engine, redis_client, livekit_room, speaker_id, segment_id, samples, start_ms, end_ms, True,
                language,
            )
        finally:
            final_in_progress.decrement()

    try:
        async for event in vad_stream:
            if event.type == vad_module.VADEventType.START_OF_SPEECH:
                segment_id = str(uuid.uuid4())
                start_ms = int(time.time() * 1000)
                draft_chunks = [frame_to_float32(f) for f in event.frames]
                full_chunks = list(draft_chunks)
                last_draft_at = time.time()
                first_draft_sent = False
                last_placeholder_at = 0.0

            elif event.type == vad_module.VADEventType.INFERENCE_DONE:
                if not segment_id or not event.speaking:
                    continue
                new_frames = [frame_to_float32(f) for f in event.frames]
                draft_chunks.extend(new_frames)
                full_chunks.extend(new_frames)
                now = time.time()
                language = speaker_languages.get(speaker_id, DEFAULT_SPEAKER_LANGUAGE)

                if getattr(engine, "uses_hosted_engine", lambda _lang: False)(language):
                    # Sarvam speaker: placeholder + sparse Sarvam drafts (see
                    # SARVAM_DRAFT_INTERVAL_S above), never a local draft.
                    sparse_drafts = SARVAM_DRAFT_INTERVAL_S > 0
                    if not first_draft_sent and (
                        last_placeholder_at == 0.0
                        or (not sparse_drafts and now - last_placeholder_at >= PLACEHOLDER_REFRESH_S)
                    ):
                        last_placeholder_at = now
                        await publish_placeholder(redis_client, livekit_room, speaker_id, segment_id, start_ms, language)
                    if not sparse_drafts or now - last_draft_at < SARVAM_DRAFT_INTERVAL_S:
                        continue
                    if draft_task and not draft_task.done():
                        continue
                    last_draft_at = now
                    samples = np.concatenate(full_chunks)[-HOSTED_DRAFT_WINDOW_SAMPLES:]
                    draft_task = asyncio.create_task(
                        transcribe_and_publish(
                            engine, redis_client, livekit_room, speaker_id,
                            segment_id, samples, start_ms, int(now * 1000), False,
                            language, is_first_draft=not first_draft_sent,
                        )
                    )
                    first_draft_sent = True
                    continue

                if now - last_draft_at < DRAFT_INTERVAL_S:
                    continue
                if draft_task and not draft_task.done():
                    continue  # previous draft still transcribing; skip this tick
                if final_in_progress.is_set():
                    continue  # a final (any speaker) is using the shared model right now
                last_draft_at = now
                samples = np.concatenate(draft_chunks)
                if samples.size > DRAFT_WINDOW_SAMPLES:
                    samples = samples[-DRAFT_WINDOW_SAMPLES:]
                    draft_chunks = [samples]  # collapse so future ticks don't re-grow from the full history
                draft_task = asyncio.create_task(
                    transcribe_and_publish(
                        engine, redis_client, livekit_room, speaker_id,
                        segment_id, samples, start_ms, int(now * 1000), False,
                        language, is_first_draft=not first_draft_sent,
                    )
                )
                first_draft_sent = True

            elif event.type == vad_module.VADEventType.END_OF_SPEECH:
                if segment_id:
                    if draft_task and not draft_task.done():
                        # Let the in-flight draft land first so the final
                        # (complete) text isn't overwritten by a slower,
                        # now-stale draft call finishing after it.
                        await draft_task
                    samples = frame_to_float32(event.frames[0])
                    await run_final(samples, int(time.time() * 1000))
                segment_id = None
                draft_chunks = []
                full_chunks = []
                draft_task = None
    except asyncio.CancelledError:
        # The track or participant went away mid-sentence (mic swap, or they
        # left the call) — transcribe whatever was buffered as a final rather
        # than silently dropping the last thing they said. Uses full_chunks,
        # not draft_chunks, so a long segment cut off here still includes its
        # start, not just the trailing 10-second draft window.
        if segment_id and full_chunks:
            samples = np.concatenate(full_chunks)
            await run_final(samples, int(time.time() * 1000))
    finally:
        feed_task.cancel()
        if draft_task:
            draft_task.cancel()
        await vad_stream.aclose()
        await audio_stream.aclose()


async def transcribe_and_publish(
    engine, redis_client, livekit_room, speaker_id, segment_id, samples, start_ms, end_ms, is_final, language,
    is_first_draft=False,
):
    if samples.size == 0:
        return
    text = await engine.transcribe(samples, 16000, language=language, is_final=is_final)
    if not text:
        return
    engine_name = engine.name_for(language, is_final)
    now_ms = int(time.time() * 1000)
    # Caption delay: how long after end_ms -- when *this agent's* VAD
    # reported the pause, not the instant the speaker actually stopped --
    # this text became available to publish. It covers transcription time
    # (plus any wait for a final's exclusive lock, see final_in_progress)
    # only: it does NOT include Silero's own pause-confirmation latency
    # (VAD waits for a bit of trailing silence before firing END_OF_SPEECH/
    # INFERENCE_DONE, so end_ms is already somewhat after the real pause)
    # or the network time for that audio to reach this agent from the
    # speaker's browser. Report it with that caveat, not as the full
    # mic-to-screen latency the architecture doc's "Caption delay" metric
    # actually wants -- that also needs those two pieces, which aren't
    # measured here.
    delay_ms = now_ms - end_ms
    print(f"[caption_delay] {'final' if is_final else 'draft'} lang={language} engine={engine_name} delay_ms={delay_ms}")
    if is_first_draft:
        # The architecture doc's other half of "Caption delay": time to
        # first draft word, from start_ms (when VAD first reported speech
        # starting) rather than end_ms -- how long before *anything*
        # appears on screen after someone starts talking, not how long
        # after they stop.
        print(f"[time_to_first_draft] lang={language} engine={engine_name} ms={now_ms - start_ms}")
    await publish(
        redis_client, livekit_room, speaker_id, segment_id, text, is_final, start_ms, end_ms,
        language, engine_name,
    )


async def publish_placeholder(redis_client, livekit_room, speaker_id, segment_id, start_ms, language):
    """A "…" draft for a Sarvam speaker who's just started talking -- shows
    who's speaking right away. It's a draft (isFinal False), so the browser
    replaces it with the real text under the same segment id, screen readers
    never announce it (they only hear finals), and it's never saved to the
    transcript (only finals are)."""
    now_ms = int(time.time() * 1000)
    await publish(
        redis_client, livekit_room, speaker_id, segment_id, PLACEHOLDER_TEXT, False, start_ms, now_ms,
        language, "placeholder",
    )


async def publish(redis_client, livekit_room, speaker_id, segment_id, text, is_final, start_ms, end_ms, lang, engine_name):
    message = {
        "livekitRoom": livekit_room,
        "speakerId": speaker_id,
        "segmentId": segment_id,
        "text": text,
        "isFinal": is_final,
        "lang": lang,
        "startMs": start_ms,
        "endMs": end_ms,
        "engine": engine_name,
    }
    await redis_client.publish(CAPTIONS_CHANNEL, json.dumps(message))


if __name__ == "__main__":
    # Each job (one call) runs in its own process, and every process loads the
    # speech models in prewarm. On a small server, keep few idle processes
    # waiting (AGENT_IDLE_PROCESSES, e.g. 1) so they don't each hold a copy of
    # the models; locally the library default is fine. Loading the models can
    # also take longer than the default startup timeout on a small CPU.
    options = {"entrypoint_fnc": entrypoint, "prewarm_fnc": prewarm, "initialize_process_timeout": 120}
    if os.environ.get("AGENT_IDLE_PROCESSES"):
        options["num_idle_processes"] = int(os.environ["AGENT_IDLE_PROCESSES"])
    cli.run_app(WorkerOptions(**options))
