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
  (changing or resetting a password logs out every other session),
  "Continue with Google/Microsoft" sign-in, and linking either to an
  existing account from Account settings.
- **Calls**: LiveKit video/audio with mute and camera controls, a lobby with
  a live camera/mic preview before joining, host admission (admit/deny),
  co-hosts, mute/remove participants, reactions, raised hands, chat and
  typed speech over Socket.IO. A LiveKit webhook marks a call ended if
  everyone leaves without the host pressing "End call."
- **Scheduling**: create a call now or for later, invite people by name or
  by typing any email (an account-less invitee just gets emailed, and sees
  the call on their dashboard once they do sign up — but doesn't skip the
  lobby, since we never verify that they actually own that address), edit
  or cancel a scheduled call. A host who connects Google/Outlook Calendar
  (Account settings) also gets invited calls added as real calendar events,
  with invitees as attendees — otherwise they just get it by email and an
  `.ics` download.
- **Dashboard**: your calls (upcoming/live first, past calls collapsed) and
  an upcoming-calls sidebar.
- **Live captions (English, Hindi, Hinglish)**: the `captions/` Python
  service joins each call as a hidden LiveKit participant, runs Silero VAD
  per speaker to segment speech on pauses, and transcribes with a
  self-hosted faster-whisper model (a dedicated English model, plus a
  multilingual one for Hindi/Hinglish) — a draft caption every couple of
  seconds while someone's still talking, replaced by the final text once
  they pause. **Hindi/Hinglish should use the hosted Sarvam engine**
  (`STT_ENGINE=sarvam`, `SARVAM_API_KEY`) — local Whisper is far less
  accurate at both (see Caption accuracy below). With Sarvam on, a
  Hindi/Hinglish speaker gets a "…" placeholder as soon as they start
  talking, a Sarvam draft every `SARVAM_DRAFT_INTERVAL_S` seconds (default
  4) during longer speech, and the final when they pause; short phrases go
  straight from "…" to the final. Per-viewer caption
  settings: text size, high-contrast, top/bottom placement, and — for
  Hindi/Hinglish — Devanagari or a romanized Latin script. Final captions
  are saved (unless the host has turned that off, see Privacy below) and
  show up in the transcript.
- **After the call**: a searchable transcript of chat, typed-speech, and
  captioned speech, downloadable as text, plus an AI summary with action
  items (Gemini) built from all three, merged in chronological order —
  optional, generated automatically a few seconds after a call ends (so the
  last captions have time to save) if `GEMINI_API_KEY` is set, skipped
  gracefully if it isn't.
- **Privacy**: a host can turn off saving captions/chat for a call entirely
  (at creation or live, mid-call) — they're still relayed live to everyone
  on the call, just never written to the database. Whatever is saved is
  auto-deleted 30 days after the call ends, regardless of that setting.
  Anyone joining sees whether this call's transcript is being saved before
  they join.

Postgres migrations (`api/src/db/migrations/`) run automatically on API
startup — no separate migration step needed.

## Caption accuracy

Measured with `captions/scripts/accuracy_study.py` on 90 real,
human-transcribed clips (30 per language, 3–12 s each), built by
`captions/scripts/fetch_accuracy_dataset.py` from public datasets. Word
error rate (WER), lower is better:

| Language | Dataset | Engine | Mean WER | Median WER |
|---|---|---|---|---|
| English (Indian accents) | Svarah (AI4Bharat) | Whisper `base.en` | 13.6% | 8.4% |
| Hindi | FLEURS hi_in (Google) | Whisper `small` | 58.7% | 56.2% |
| Hindi | FLEURS hi_in (Google) | Sarvam `saaras:v4` | **11.3%** | 6.2% |
| Hinglish | MUCS 2021 Hindi-English | Whisper `small` | 81.6% | 87.8% |
| Hinglish | MUCS 2021 Hindi-English | Sarvam `saaras:v4` (codemix) | **46.9%** | 46.9% |

Sarvam beat Whisper on all 30 Hindi clips, and on 28 of 30 Hinglish clips
(2 ties). Whisper returned nothing at all for 6 of the Hinglish clips. This
is why Hindi/Hinglish captions go to Sarvam whenever it's configured.

Caveats: FLEURS is read speech (cleaner than a real call, and Whisper may
have seen it in training). Some MUCS clip boundaries are loose and its own
transcripts are inconsistent (e.g. "pallindrome", Thunderbird in
Devanagari), which pushes both engines' Hinglish numbers up. 30 clips per
language is enough to compare engines, not to pin exact percentages. Many
English errors are names and number formatting ("3" vs "three"). Full
per-clip results: `captions/scripts/results/real_accuracy_manifest.json`.
Dataset credits and licences: `captions/scripts/real_data/ATTRIBUTION.md`
(created by the fetch script).

## Limitations

**The API process keeps call state in memory, not just in Postgres/Redis** —
lobby requests, raised hands, who's joined media, per-socket rate-limit
counters, and the save-transcript setting are all plain in-process `Map`s
in `api/src/sockets/index.js` (and `express-rate-limit`'s default store is
in-memory too). Everyone in a given call needs to be talking to the *same*
API process for these to work. This is fine for the one-process deployment
this is built for, but it means **the API cannot simply be run as multiple
replicas behind a load balancer** without first moving that state into
Redis (which already carries the Socket.IO cross-instance adapter and the
captions pub/sub, so it's the natural place) — scaling past one API
instance is a real piece of follow-up work, not a config change.

**Google Calendar, while your Google Cloud project is in "Testing" mode:**
`calendar.events` is a sensitive scope, so until the OAuth consent screen is
submitted for verification (not required for self-hosting/personal use —
only if you want it to work for arbitrary Google accounts without each one
being added as a test user), Google caps refresh tokens at 7 days and shows
an "unverified app" warning on the consent screen. Fine for a demo or a
self-hosted instance with a short, known list of users; a connected
calendar will just need reconnecting roughly weekly otherwise.

## Deploying

See [deploy/README.md](deploy/README.md): one Azure VM (Docker Compose, Caddy for HTTPS) plus LiveKit Cloud for video.

## Running it locally

1. `cp .env.example .env` and fill in secrets.
2. `cd infra && docker compose up` — starts LiveKit, Redis, Postgres.
3. `cd api && npm install && npm run dev` — API on :4000.
4. `cd web && npm install && npm run dev` — web app on :5173.
5. `cd captions && pip install -r requirements.txt && python agent.py dev` —
   captions worker. First run downloads *two* faster-whisper models
   (`WHISPER_MODEL_SIZE_EN`, default `base.en`, and `WHISPER_MODEL_SIZE_MULTI`,
   default `small`, for Hindi/Hinglish) from Hugging Face, which can take
   longer than the agent's job-startup timeout — run `python -c
   "from faster_whisper import WhisperModel; WhisperModel('base.en'); WhisperModel('small')"`
   once beforehand so both are cached.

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
