import { test, expect, request } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const API_BASE = "http://localhost:4000";

async function registerHost() {
  const api = await request.newContext();
  const email = `pw-a11y-${Date.now()}-${Math.random().toString(36).slice(2)}@example.invalid`;
  const res = await api.post(`${API_BASE}/api/auth/register`, {
    data: { email, password: "password123", displayName: "Accessibility Host" },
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
    data: { title, requireAdmission: true },
  });
  if (!res.ok()) throw new Error(`create room failed: ${res.status()} ${await res.text()}`);
  const room = await res.json();
  await api.dispose();
  return room;
}

// Same tags Wave/Lighthouse check for WCAG 2 A/AA; best-practice rules (e.g.
// "region") are left out on purpose -- real conformance issues are the bar
// here, not axe's stylistic opinions.
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function checkNoViolations(page) {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations, summarize(results.violations)).toEqual([]);
}

test.describe("accessibility", () => {
  test("the sign-in/sign-up screen has no WCAG 2 A/AA violations", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Log in|Sign up/i }).first()).toBeVisible();
    await checkNoViolations(page);
  });

  test("the guest lobby entry screen has no WCAG 2 A/AA violations", async ({ page }) => {
    await page.goto("/rooms/00000000-0000-0000-0000-000000000000/lobby");
    await expect(page.getByLabel("Your name")).toBeVisible();
    await checkNoViolations(page);
  });

  // The entry screen above is "need_auth" -- before a real room is even
  // fetched, so it never renders the save_transcript privacy note at all.
  // That's exactly the gap that let a contrast violation in that note ship
  // undetected: reach the actual "waiting" state, with a real room, so the
  // note is on screen when axe runs.
  test("the guest lobby waiting screen has no WCAG 2 A/AA violations", async ({ page, context, browser }) => {
    const { token, user } = await registerHost();
    const room = await createRoom(token, `Accessibility waiting-room ${Date.now()}`);

    // The host has to actually join first -- joining first is what flips the
    // room to "live", which is when a non-host's join_room gets a "waiting"
    // result instead of "not_found".
    const hostContext = await browser.newContext();
    await hostContext.grantPermissions(["camera", "microphone"]);
    const hostPage = await hostContext.newPage();
    await hostPage.addInitScript(
      ([t, u]) => {
        localStorage.setItem("token", t);
        localStorage.setItem("user", u);
      },
      [token, JSON.stringify(user)]
    );
    await hostPage.goto(`/rooms/${room.id}/lobby`);
    await expect(hostPage).toHaveURL(new RegExp(`/rooms/${room.id}/call$`), { timeout: 20_000 });

    await context.grantPermissions(["camera", "microphone"]);
    await page.goto(`/rooms/${room.id}/lobby`);
    await page.getByLabel("Your name").fill("Accessibility Guest");
    await page.getByRole("button", { name: "Join as guest" }).click();
    await expect(page.getByText("Waiting for the host to let you in")).toBeVisible({ timeout: 15_000 });

    await checkNoViolations(page);
    await hostContext.close();
  });

  test("the authenticated dashboard has no WCAG 2 A/AA violations", async ({ page }) => {
    const { token, user } = await registerHost();
    await page.addInitScript(
      ([t, u]) => {
        localStorage.setItem("token", t);
        localStorage.setItem("user", u);
      },
      [token, JSON.stringify(user)]
    );
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Start a call" })).toBeVisible();
    await checkNoViolations(page);
  });

  test("the in-call screen has no WCAG 2 A/AA violations", async ({ page, context }) => {
    await context.grantPermissions(["camera", "microphone"]);
    const { token, user } = await registerHost();
    const room = await createRoom(token, `Accessibility call ${Date.now()}`);
    await page.addInitScript(
      ([t, u]) => {
        localStorage.setItem("token", t);
        localStorage.setItem("user", u);
      },
      [token, JSON.stringify(user)]
    );
    await page.goto(`/rooms/${room.id}/lobby`);
    await expect(page).toHaveURL(new RegExp(`/rooms/${room.id}/call$`), { timeout: 20_000 });
    await checkNoViolations(page);
  });

  // Previously not scanned at all -- the other instance of the same
  // contrast bug the waiting-screen test above now catches lived here too.
  test("the transcript screen has no WCAG 2 A/AA violations", async ({ page }) => {
    const { token, user } = await registerHost();
    const room = await createRoom(token, `Accessibility transcript ${Date.now()}`);
    await page.addInitScript(
      ([t, u]) => {
        localStorage.setItem("token", t);
        localStorage.setItem("user", u);
      },
      [token, JSON.stringify(user)]
    );
    await page.goto(`/rooms/${room.id}/transcript`);
    await expect(page.getByRole("heading", { name: room.title })).toBeVisible();
    await checkNoViolations(page);
  });
});

async function settle(page) {
  // Lets short entrance animations (e.g. Lobby's Card has a 0.2s fade-in)
  // finish before axe reads computed colors -- mid-fade opacity otherwise
  // reads as a false-positive contrast violation.
  await page.waitForTimeout(300);
}

function summarize(violations) {
  if (violations.length === 0) return "";
  return violations
    .map((v) => `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node${v.nodes.length === 1 ? "" : "s"})\n  ${v.helpUrl}`)
    .join("\n");
}
