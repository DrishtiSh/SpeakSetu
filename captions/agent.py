"""Captions service: joins each LiveKit room as a hidden participant and
turns each person's audio into live captions.

Each person sends their own microphone track, so the engine always knows
who is speaking and doesn't need to separate voices (see architecture doc).

Run with: python agent.py dev   (LiveKit Agents CLI; needs LIVEKIT_URL/KEY/SECRET)
"""

import os

from dotenv import load_dotenv
from livekit.agents import JobContext, WorkerOptions, cli

from engines import get_engine

load_dotenv()


async def entrypoint(ctx: JobContext):
    engine = get_engine(os.environ.get("STT_ENGINE", "faster_whisper"))

    await ctx.connect()

    # TODO:
    #   - for each remote participant's audio track, run `engine.process(...)`
    #   - publish each caption event to Redis channel `captions:<roomId>`
    #     ({ roomId, speakerId, segmentId, text, isFinal, lang, startMs, endMs })
    #   - listen for `set_language` updates relayed through Redis to pick the
    #     right language per speaker


if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))
