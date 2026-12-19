# SpeakSetu

*Speak + Setu (Hindi: "bridge") — a bridge built of speech.*

Open-source video calling with live English/Hindi captions, typed-speech
read-aloud, and a searchable post-call transcript + AI summary. Built for
deaf and hard-of-hearing users, people with speech difficulties, noisy
environments, and schools/clinics/NGOs that want to self-host.

WebRTC (via LiveKit) carries audio/video; Socket.IO carries all text
(captions, chat, typed speech, raised hands). See `docs/architecture.md`
for the full design — real-time flows, data model, API/event reference,
build plan and risks.

## Layout

```
web/        React + Vite + Tailwind — the call UI
api/        Node: Express + Socket.IO — auth, rooms, transcripts, real-time events
captions/   Python: LiveKit Agents — joins each call, turns audio into captions
infra/      docker-compose.yml — LiveKit, Redis, Postgres
docs/       architecture.md (full spec)
```

## Status

Calls, accounts and scheduling work end to end:

- **Accounts**: sign-in/register (JWT, Redis-backed logout blacklisting),
  guest join with no account needed, rename, change/forgot/reset password
  (changing or resetting a password logs out every other session).
- **Calls**: LiveKit video/audio with mute and camera controls, a lobby with
  a live camera/mic preview before joining, host admission (admit/deny),
  co-hosts, mute/remove participants, reactions, raised hands, chat and
  typed speech over Socket.IO. A LiveKit webhook marks a call ended if
  everyone leaves without the host pressing "End call."
- **Scheduling**: create a call now or for later, invite people by name,
  edit or cancel a scheduled call, add it to a calendar.
- **Dashboard**: your calls (upcoming/live first, past calls collapsed) and
  an upcoming-calls sidebar.
- **Live captions (English)**: the `captions/` Python service joins each
  call as a hidden LiveKit participant, runs Silero VAD per speaker to
  segment speech on pauses, and transcribes with a self-hosted
  faster-whisper model — a draft caption every couple of seconds while
  someone's still talking, replaced by the final text once they pause.
  Final captions are saved and show up in the transcript. Hindi/Hinglish
  and the hosted Sarvam engine are still to come.
- **After the call**: a searchable transcript of chat, typed-speech, and
  captioned speech, downloadable as text, plus an AI summary with action
  items (Gemini) built from all three, merged in chronological order —
  optional, generated automatically a few seconds after a call ends (so the
  last captions have time to save) if `GEMINI_API_KEY` is set, skipped
  gracefully if it isn't.

Postgres migrations (`api/src/db/migrations/`) run automatically on API
startup — no separate migration step needed.

## Running it locally

1. `cp .env.example .env` and fill in secrets.
2. `cd infra && docker compose up` — starts LiveKit, Redis, Postgres.
3. `cd api && npm install && npm run dev` — API on :4000.
4. `cd web && npm install && npm run dev` — web app on :5173.
5. `cd captions && pip install -r requirements.txt && python agent.py dev` —
   captions worker. First run downloads the faster-whisper model
   (`WHISPER_MODEL_SIZE`, default `base.en`) from Hugging Face, which can
   take longer than the agent's job-startup timeout — run `python -c
   "from faster_whisper import WhisperModel; WhisperModel('base.en')"` once
   beforehand so it's cached.

**On Linux:** `infra/livekit.yaml` points its webhook at
`host.docker.internal`, which Docker resolves for you on Mac and Windows
but not on Linux. Either add this to the `livekit` service in
`infra/docker-compose.yml`:
```yaml
extra_hosts:
  - "host.docker.internal:host-gateway"
```
or point the webhook URL in `infra/livekit.yaml` at the host's real
Docker-bridge IP instead.
