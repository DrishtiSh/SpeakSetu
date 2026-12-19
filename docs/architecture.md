# Architecture

## Problem and goal

WHO estimates about 63 million people in India have significant hearing
loss. For them, a video call is mostly faces moving. Big apps offer live
captions, but these often struggle with Indian accents, Hindi, and
Hinglish (Hindi and English mixed in one sentence). They also only go one
way: someone who can't or doesn't want to speak has no easy way to answer.

Captions are also a WCAG requirement (1.2.4, Level AA, captions for live
audio) and part of India's GIGW 3.0.

**Goal.** An open-source video-call app where:

1. Everyone's speech appears as live captions under their video, in
   English or Hindi, within about two seconds.
2. Anyone can type a message, and the app reads it aloud to the others, so
   the call works both ways.
3. Every call ends with a searchable transcript and a short AI summary.

Who it helps: deaf and hard-of-hearing people, people with speech
difficulties, anyone on a call in a noisy place, and schools, clinics and
NGOs that want a call tool they can run themselves.

## Features

First version supports calls of 2–4 people, English and Hindi only.
Everything else waits until it works well.

**First version**
- Rooms: sign in, create a call, share its link, wait in a lobby until the
  host admits you.
- Call basics: video/audio, mute, camera on/off, pin one video large (e.g.
  a sign-language interpreter).
- Live captions under each person's video, English or Hindi. Grey (draft)
  words turn white once final. Each person picks their spoken language on
  join.
- Caption settings: text size, high-contrast mode, captions under video or
  in a side panel.
- Typed speech: type a message, it appears in chat and is read aloud on
  everyone's device.
- Chat and raise hand, with a sound + on-screen alert.
- Transcript: searchable, who-said-what-and-when, downloadable as text.
- AI summary: short Gemini summary with decisions and action items.
- Accessible app: fully keyboard- and screen-reader-usable.

**Later**
- Per-viewer translation between English and Hindi.
- Server-side voice for typed speech (one consistent voice for everyone).
- More Indian languages (Kannada, Tamil).
- Screen sharing and call recording.
- Finger-spelling recognition via MediaPipe (stretch goal).

## Tech stack

WebRTC carries audio/video; WebSockets carry all text (captions, chat,
typed speech, raised hands). Four services run side by side: the React
app, a Node service, a LiveKit media server, and a Python captions
service.

Each person sends their own microphone track, so the captions service
always knows who is speaking — it doesn't need to separate voices.

Audio/video go through LiveKit. Captions reach the Node service from the
Python service through Redis, then go to every browser as Socket.IO
events, alongside chat and typed speech.

| Part | Choice | Why |
|---|---|---|
| Web app | React + Vite + Tailwind, `livekit-client`, `@livekit/components-react` | Ready-made video tiles and controls |
| Media server (WebRTC) | LiveKit, open source | Routes audio/video between everyone in a call, built-in TURN for difficult networks |
| Node service | Express + Socket.IO, `livekit-server-sdk` | REST for sign-in/rooms/transcripts, LiveKit tokens; WebSockets for chat, raised hands, typed speech, captions |
| Captions service | Python 3.11 + LiveKit Agents | Joins each call as a hidden participant, turns each person's audio into text |
| Speech-to-text | `faster-whisper` (self-hosted) or Sarvam (hosted, Indian languages + Hinglish) | Both behind one interface, so you can switch and compare |
| Inter-service messages | Redis pub/sub + Socket.IO Redis adapter | Captions service publishes; Node service sends to the right room |
| Database | PostgreSQL, plain SQL via `pg` | Users, rooms, transcripts, chat, summaries |
| Summaries | Gemini API | — |
| Hosting | LiveKit Cloud free plan or self-hosted LiveKit in Docker; Node+Redis on Render/Railway; Postgres on Neon/Supabase | Socket.IO needs a long-running server, so Node can't run on Vercel functions |

LiveKit can also send captions on its own `lk.transcription` text stream.
Routing them through Socket.IO instead keeps all text on one path and
saves it in one place. The built-in stream is a quick fallback if the
custom pipeline falls behind.

## Code layout

```
web/        React app
api/        Node: Express + Socket.IO
captions/   Python: LiveKit agent + speech-to-text engines
infra/      docker-compose.yml (LiveKit, Redis, Postgres)
```

## Real-time flows

Four flows make up the app. Captions are the hard one: final text within
~2s of a phrase ending, draft words showing sooner.

### 1. Joining a call
1. User opens the call link; web app calls `POST /api/rooms/:id/token`
   with their JWT.
2. Node service checks they're allowed in, creates a LiveKit access token
   for this room + person.
3. Browser connects to LiveKit (WebRTC) for media and Socket.IO for text,
   joining the room's channel.
4. LiveKit sends the captions service into the room as soon as the call
   starts.

### 2. Live captions
1. A person speaks; their mic audio goes to LiveKit.
2. Captions service, listening to that person's audio, detects speech with
   Silero voice detection.
3. The STT engine sends draft text while they speak, final text when the
   phrase ends.
4. Captions service publishes
   `{ livekitRoom, speakerId, segmentId, text, isFinal, lang, startMs, endMs, engine }`
   to one fixed Redis channel, `captions` — the agent only knows the LiveKit
   room name, not the app's own room id, so the Node service looks that up
   itself from `livekitRoom`.
5. Node service sends it to everyone in the room as a `caption` event and
   saves final text to Postgres.
6. Each browser updates the caption under that speaker's video. Text with
   the same `segmentId` replaces the draft, so words don't jump around.

### 3. Typed speech
1. User types a message, presses Enter; browser sends a `typed_speech`
   event.
2. Node service saves it, sends it to everyone in the room.
3. Every other browser shows it and reads it aloud in the sender's
   language with `speechSynthesis`. Anyone can switch read-aloud off.

### 4. After the call
1. A call ends either because the host presses "End call," or — when
   everyone leaves without that — because LiveKit calls the Node service's
   webhook with `room_finished`. Either path marks the room `ended`.
2. Either path also asks Gemini for a summary with action items, built from
   the call's saved chat, typed-speech, and captioned speech, merged in
   chronological order. Waits a few seconds first, since a caption's final
   text can land slightly after the call-ended event that triggers this.
   Skipped if `GEMINI_API_KEY` isn't set, or if nothing was said or typed —
   a call still has a transcript either way, just no summary.
3. The host, or anyone who was ever admitted into the call, can open the
   transcript + summary, search them, download the transcript as text.

## Data model

| Table | Main columns | Notes |
|---|---|---|
| `users` | id, email, password_hash, display_name, spoken_language, caption_settings (jsonb) | Caption size/contrast follow the user between calls |
| `rooms` | id, host_id, title, livekit_room, status, scheduled_for, require_admission, created_at, ended_at | status: waiting / live / ended / cancelled |
| `room_participants` | room_id, user_id, role, spoken_language, joined_at, left_at | role: host / cohost / guest |
| `room_invites` | room_id, user_id, invited_by, created_at | Pre-authorized to skip the lobby; not the same as having joined |
| `caption_segments` | id, room_id, speaker_id, segment_id, text, lang, start_ms, end_ms, engine | Final captions only; `engine` records which STT engine made it |
| `messages` | id, room_id, user_id, kind, text, created_at | kind: chat / typed_speech |
| `summaries` | room_id, summary, action_items (jsonb), model, created_at | One per call |

`users` also carries `is_guest` and `password_changed_at` (a password
change/reset invalidates every token issued before it). See
[`api/src/db/migrations/`](../api/src/db/migrations/) for the actual DDL —
each numbered file is applied once, in order, automatically on API startup.

## REST API (all under `/api`)

| Method | Path | What it does |
|---|---|---|
| POST | `/auth/register`, `/auth/login` | Account and JWT |
| POST | `/rooms` | Create a call, return its link |
| GET | `/rooms` | My past calls |
| GET | `/rooms/:id` | Call details and status |
| POST | `/rooms/:id/token` | LiveKit access token for this person |
| GET | `/rooms/:id/transcript` | Captions + chat in time order; `?q=` searches |
| GET | `/rooms/:id/summary` | The AI summary |
| POST | `/webhooks/livekit` | Room started/finished, checked with LiveKit's signature |
| GET | `/health` | Health check |

## Socket.IO events

JWT goes in the connection's `auth.token`, checked before any event is
accepted.

| Event | Direction | Data |
|---|---|---|
| `join_room` | browser → server | `{ roomId }` |
| `join_result` | server → browser | `{ status }`: admitted / waiting / denied / removed / not_found / cancelled / ended |
| `presence` | server → browsers | Who's in the call; each entry's `mediaJoined` is false until `media_joined` fires (still on the preview screen) |
| `media_joined` | browser → server | No payload — sent once LiveKit reports the connection as Connected |
| `lobby_request`, `lobby_request_cancelled` | server → host | A guest is waiting, or left before being let in |
| `admit`, `deny` | host/cohost → server | `{ userId }` — on reconnect, a still-waiting guest gets its `lobby_request` replayed |
| `set_admission_mode` / `admission_mode` | host → server / server → browsers | `{ requireAdmission }` — toggles the lobby for a live call |
| `make_cohost`, `revoke_cohost` | host → server | `{ userId }` — a co-host can admit, mute, remove, lower hands and toggle admission, but not end the call |
| `mute_participant` / `participant_muted` | host/cohost → server / server → browsers | `{ userId }` out; `{ userId, actorName }` back |
| `remove_participant` / `removed_from_call` | host/cohost → server / server → target | `{ userId }` — closes every tab that person has open in the call |
| `reaction` | both | `{ emoji }`, one of 👍 ❤️ 😂 😮 👏 🎉 — anything else is dropped |
| `caption` | server → browsers | `{ speakerId, segmentId, text, isFinal, lang }` — English only for now; `lang` is always `en` until Hindi/Hinglish lands |
| `chat_message` | both | `{ text, lang }` out; `{ id, userId, displayName, text, lang, at }` back — `lang` is `en` or `hi`, anything else defaults to `en` |
| `typed_speech` | both | Same shape as `chat_message` |
| `raise_hand`, `lower_hand`, `lower_all_hands` | both | `lower_all_hands` is host/cohost only, clears every hand at once |
| `set_language` | browser → server | `{ lang }`, passed to captions service via Redis (planned — stubbed today) |
| `end_call` / `call_ended` | host → server / server → room+lobby | Ends the call for everyone; also sent by the LiveKit webhook if everyone leaves without the host pressing it |
| `invited` | server → the invited user, from `POST /api/rooms` | Not a call-room event — reaches whichever of that user's own sockets happen to be connected, so a scheduled invite shows up without a page reload |

## Build plan

Six milestones over 8 weeks. Calls work first, then text, then captions,
so there's always something to demo.

- [ ] **Weeks 1–2: Calls work.** LiveKit in Docker locally, token
      endpoint, React call page with video tiles, mute/camera, sign-in,
      rooms in Postgres.
      Done when: three people on different networks (one on mobile data)
      hold a 15-minute call.
- [ ] **Week 3: Socket.IO.** Join, presence, chat, raise hand, lobby.
      Done when: after a Wi-Fi drop, the browser reconnects and chat comes
      back with no duplicate messages.
- [ ] **Weeks 4–5: English captions.** Python agent, STT interface with
      faster-whisper + one hosted engine, Redis → Socket.IO, caption
      display, saving final text.
      Done when: captions appear for every speaker, delay per phrase is
      logged.
- [ ] **Week 6: Hindi, Hinglish, typed speech.** Language choice, caption
      settings, read-aloud.
      Done when: a Hindi test script gets captions, typed messages are
      read aloud in Chrome on desktop and Android.
- [ ] **Week 7: After the call.** LiveKit webhook, transcript page with
      search, Gemini summary, text download.
      Done when: every finished call has a transcript + summary within a
      minute.
- [ ] **Week 8: Measure and launch.** Delay/accuracy tests, accessibility
      checker on the app, deploy, 2-minute demo video.
      Done when: the metrics table is filled in and the app is live.

**Testing:** pytest for the captions service (recorded audio clips with
known text), Vitest for the Node service, a Playwright test that joins two
fake browsers to a call (Chromium's fake camera/mic flags) and checks a
caption arrives.

## Metrics and résumé points

Caption delay and caption accuracy matter most, measured per STT engine
and language.

| Metric | How to measure |
|---|---|
| Caption delay | Time from end of spoken phrase to final caption on screen, plus time to first draft word. Median + slowest 5%, per engine. |
| Accuracy (WER) | ~30 short clips each in English, Hindi, Hinglish; hand-transcribe; score with `jiwer` |
| Call quality | Packet loss, RTT, bitrate from browser WebRTC stats (`getStats`) |
| Capacity | How many concurrent calls one captions machine handles before delay exceeds 2s |
| Real users | 3–5 deaf/HoH testers (e.g. via a deaf association or disability support cell), write down feedback |

Word error rate: `WER = (S + D + I) / N` — S/D/I are words swapped,
dropped, added; N is the number of words in the correct transcript.

Résumé lines (fill in real numbers once measured):
- Built an open-source video-call app with live English/Hindi captions
  (LiveKit/WebRTC, Socket.IO, Python, React); median caption delay X
  seconds across N test calls.
- Compared self-hosted Whisper with a hosted Indian-language engine on
  Hindi/Hinglish speech: X% vs Y% word error rate.
- Designed an event-driven system where a Python captions service and a
  Node real-time service exchange messages through Redis pub/sub.

## Risks

The biggest risk is captions arriving too slowly or wrong. Measure both
from week 4; be ready to switch STT engines.

| Risk | Mitigation |
|---|---|
| Whisper isn't built for live audio; chunking adds delay and can split words | Cut at pauses with VAD, short overlapping windows for drafts, smaller int8 model. Switch to hosted streaming if still too slow. |
| Hindi/Hinglish accuracy varies; Hindi may render in Latin or Devanagari | Let users choose script, test with own recorded clips, try Sarvam for mixed-language speech |
| Running STT per speaker needs real compute, more than free hosting gives | Limit demo to 3 calls at once; run captions service on a stronger machine when demoing |
| Wrong captions can mislead (names, numbers) | Clear "captions may contain mistakes" note; let host correct saved transcript later |
| Privacy: audio goes to STT, transcripts are stored | Notice on join, let host disable saving, delete transcripts after 30 days, follow India's DPDP Act |
| Not every device has a Hindi voice for read-aloud | Fall back to text + English voice; add server-side voice later |
| College/office Wi-Fi can block WebRTC | TURN over TLS on port 443; test on target networks in week 1 |
| Scope creep (translation, sign-language recognition, etc.) | Nothing outside the first-version list until week 8 is done |

**Competition.** Google Meet, Zoom and Teams already have live captions.
This app differs by being open source and self-hostable, focusing on
Hindi/Hinglish, letting typed messages be spoken (so the call works both
ways), and giving the transcript to the people in the call.
