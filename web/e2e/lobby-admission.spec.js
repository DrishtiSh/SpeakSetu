import { test, expect, request } from "@playwright/test";

// Each run registers fresh throwaway host/guest accounts and a fresh room
// against the real dev stack (api/ + Postgres/Redis/LiveKit) rather than
// mocking any of it -- there's no separate test database to reset, so
// repeated runs leave this data behind the same way this project's other
// live-tested work already does; clean it up with a one-off query
// (`DELETE FROM rooms WHERE title LIKE 'Playwright %'`, cascaded through
// room_participants/messages/etc., then matching `users`) if it piles up.
const API_BASE = "http://localhost:4000";

async function registerHost() {
  const api = await request.newContext();
  const email = `pw-host-${Date.now()}-${Math.random().toString(36).slice(2)}@example.invalid`;
  const res = await api.post(`${API_BASE}/api/auth/register`, {
    data: { email, password: "password123", displayName: "Playwright Host" },
  });
  if (!res.ok()) throw new Error(`register failed: ${res.status()} ${await res.text()}`);
  const data = await res.json();
  await api.dispose();
  return data; // { token, user }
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

async function signInAs(page, { token, user }) {
  await page.addInitScript(
    ([t, u]) => {
      localStorage.setItem("token", t);
      localStorage.setItem("user", u);
    },
    [token, JSON.stringify(user)]
  );
}

test.describe("lobby and admission", () => {
  let host, room, hostContext, hostPage;

  test.beforeEach(async ({ browser }) => {
    host = await registerHost();
    room = await createRoom(host.token, `Playwright lobby test ${Date.now()}`);

    hostContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await hostContext.grantPermissions(["camera", "microphone"]);
    hostPage = await hostContext.newPage();
    await signInAs(hostPage, host);
    await hostPage.goto(`/rooms/${room.id}/lobby`);
    // The host owns the room, so they bypass the lobby entirely -- straight
    // through to the call, never a "waiting" screen (see
    // api/src/sockets/index.js's handleJoinRoom: bypassLobby includes isHost).
    await expect(hostPage).toHaveURL(new RegExp(`/rooms/${room.id}/call$`), { timeout: 20_000 });
  });

  test.afterEach(async () => {
    await hostContext.close();
  });

  test("a guest waits in the lobby until the host admits them", async ({ browser }) => {
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await guestContext.grantPermissions(["camera", "microphone"]);
    const guestPage = await guestContext.newPage();

    await guestPage.goto(`/rooms/${room.id}/lobby`);
    await guestPage.getByLabel("Your name").fill("Playwright Guest");
    await guestPage.getByRole("button", { name: "Join as guest" }).click();

    await expect(guestPage.getByText("Waiting for the host to let you in")).toBeVisible({ timeout: 15_000 });
    // Still on the lobby route -- not admitted yet.
    await expect(guestPage).toHaveURL(new RegExp(`/rooms/${room.id}/lobby$`));

    await hostPage.getByRole("button", { name: /Lobby \(1 waiting\)/ }).click();
    await hostPage.getByRole("button", { name: "Admit Playwright Guest" }).click();

    await expect(guestPage).toHaveURL(new RegExp(`/rooms/${room.id}/call$`), { timeout: 15_000 });

    await guestContext.close();
  });

  test("the host can deny a guest's request to join", async ({ browser }) => {
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await guestContext.grantPermissions(["camera", "microphone"]);
    const guestPage = await guestContext.newPage();

    await guestPage.goto(`/rooms/${room.id}/lobby`);
    await guestPage.getByLabel("Your name").fill("Playwright Denied Guest");
    await guestPage.getByRole("button", { name: "Join as guest" }).click();
    await expect(guestPage.getByText("Waiting for the host to let you in")).toBeVisible({ timeout: 15_000 });

    await hostPage.getByRole("button", { name: /Lobby \(1 waiting\)/ }).click();
    await hostPage.getByRole("button", { name: "Deny Playwright Denied Guest" }).click();

    await expect(guestPage.getByText("The host declined your request")).toBeVisible({ timeout: 15_000 });
    // Denied, not silently dropped back to the lobby route.
    await expect(guestPage).toHaveURL(new RegExp(`/rooms/${room.id}/lobby$`));

    await guestContext.close();
  });

  test("a second guest waiting at the same time doesn't see the first guest admitted", async ({ browser }) => {
    const guestAContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await guestAContext.grantPermissions(["camera", "microphone"]);
    const guestAPage = await guestAContext.newPage();
    await guestAPage.goto(`/rooms/${room.id}/lobby`);
    await guestAPage.getByLabel("Your name").fill("Guest A");
    await guestAPage.getByRole("button", { name: "Join as guest" }).click();
    await expect(guestAPage.getByText("Waiting for the host to let you in")).toBeVisible({ timeout: 15_000 });

    const guestBContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await guestBContext.grantPermissions(["camera", "microphone"]);
    const guestBPage = await guestBContext.newPage();
    await guestBPage.goto(`/rooms/${room.id}/lobby`);
    await guestBPage.getByLabel("Your name").fill("Guest B");
    await guestBPage.getByRole("button", { name: "Join as guest" }).click();
    await expect(guestBPage.getByText("Waiting for the host to let you in")).toBeVisible({ timeout: 15_000 });

    await hostPage.getByRole("button", { name: /Lobby \(2 waiting\)/ }).click();
    await hostPage.getByRole("button", { name: "Admit Guest A" }).click();

    await expect(guestAPage).toHaveURL(new RegExp(`/rooms/${room.id}/call$`), { timeout: 15_000 });
    // Guest B is untouched -- still waiting, not swept in by Guest A's admission.
    await expect(guestBPage.getByText("Waiting for the host to let you in")).toBeVisible();
    await expect(guestBPage).toHaveURL(new RegExp(`/rooms/${room.id}/lobby$`));

    await guestAContext.close();
    await guestBContext.close();
  });

  test("the join privacy notice stays up past the old 4s auto-hide and can be dismissed", async () => {
    // It's a ~25-word notice -- a flat few-second auto-hide doesn't give
    // everyone time to read it (WCAG 2.2.1). It must persist until closed,
    // not just get a longer timer, so wait past what the old 4s timeout
    // (and a generous margin) would have cleared it at.
    // Scoped to a <span> -- the same text also exists in a sr-only live
    // region (for screen readers), which is a separate thing from the
    // visible, dismissible toast this test is actually checking.
    const notice = hostPage.locator("span", { hasText: "Everyone in this call can view the transcript afterward" });
    await expect(notice).toBeVisible();
    await hostPage.waitForTimeout(6000);
    await expect(notice).toBeVisible();

    await hostPage.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).not.toBeVisible();
  });
});
