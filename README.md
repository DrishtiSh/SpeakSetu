# Captioned Video Calls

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

Repo scaffold only — folders, configs, and empty service stubs. No feature
code yet. Milestone 1 ("calls work") is next: see `docs/architecture.md`.

## Running it locally (once services are implemented)

1. `cp .env.example .env` and fill in secrets.
2. `cd infra && docker compose up` — starts LiveKit, Redis, Postgres.
3. `cd api && npm install && npm run dev` — API on :4000.
4. `cd web && npm install && npm run dev` — web app on :5173.
5. `cd captions && pip install -r requirements.txt && python agent.py dev` —
   captions worker.
