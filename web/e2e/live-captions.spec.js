import { test, expect, request } from "@playwright/test";

// Every other spec in this directory only needs camera/mic *permission* --
// Chromium's default fake device streams silence/a synthetic pattern, so no
// caption is ever expected to actually arrive. This spec is the one place
// that claim gets checked end to end: Chromium's fake mic plays back a real
// WAV file (wired up in playwright.config.js's "chromium-live-caption-audio"
// project, via --use-file-for-fake-audio-capture), a host joins a real call,
// and a caption has to actually appear on screen -- a failure here means the
// browser-to-LiveKit-to-captions-agent-to-Redis-to-Socket.IO-to-browser path
// is broken somewhere, not just that a mock was wired up correctly.
//
// Needs everything playwright.config.js's other specs need (API dev server,
// Postgres/Redis/LiveKit via infra/docker-compose.yml), PLUS the Python
// captions worker itself running and registered with that same LiveKit
// instance: `cd captions && python agent.py dev`. Without it, this test times
// out waiting for a caption that will never come -- that's a real signal
// ("the captions worker isn't up"), not a flaky test.
const API_BASE = "http://localhost:4000";

async function registerHost() {
  const api = await request.newContext();
  const email = `pw-live-caption-${Date.now()}-${Math.random().toString(36).slice(2)}@example.invalid`;
  const res = await api.post(`${API_BASE}/api/auth/register`, {
    data: { email, password: "password123", displayName: "Live Caption Host" },
  });
  if (!res.ok()) throw new Error(`register failed: ${res.status()} ${await res.text()}`);
  const data = await res.json();
  await api.dispose();
  return data;
}

async function createRoom(token, title) {
  const api = await request.newContext();
  const res = await api.post(`${API_BASE}/api/rooms`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { title },
  });
  if (!res.ok()) throw new Error(`create room failed: ${res.status()} ${await res.text()}`);
  const room = await res.json();
  await api.dispose();
  return room;
}

test("a real caption appears from fake-mic audio played through the actual captions pipeline", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["camera", "microphone"]);
  const { token, user } = await registerHost();
  const room = await createRoom(token, `Live caption test ${Date.now()}`);

  await page.addInitScript(
    ([t, u]) => {
      localStorage.setItem("token", t);
      localStorage.setItem("user", u);
    },
    [token, JSON.stringify(user)]
  );
  await page.goto(`/rooms/${room.id}/lobby`);
  await expect(page).toHaveURL(new RegExp(`/rooms/${room.id}/call$`), { timeout: 20_000 });

  // en.wav's reference line (captions/scripts/accuracy_manifest.json) is
  // "The quick brown fox jumps over the lazy dog while the team reviews the
  // quarterly report." -- faster-whisper won't necessarily get every word,
  // but a few seconds of real speech should get at least "fox" or "dog" into
  // a draft or final. Chromium loops the file, and the agent's VAD needs a
  // little trailing silence to even fire a draft, so give this real room for
  // a full loop or two rather than the snappier timeouts the mocked specs use.
  const caption = page.locator("p", { hasText: user.display_name }).first();
  await expect(caption).toContainText(/fox|dog|quick|brown|lazy|team|report/i, { timeout: 45_000 });
});
