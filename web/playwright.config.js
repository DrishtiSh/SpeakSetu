import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

// Needs the rest of the stack already running: the API dev server
// (api/, port 4000) with Postgres/Redis/LiveKit up (infra/docker-compose.yml)
// -- this config only starts the frontend dev server itself. live-captions.spec.js
// additionally needs the Python captions worker running (cd captions &&
// python agent.py dev) -- see that file for why.
const liveCaptionAudioFixture = fileURLToPath(
  new URL("../captions/scripts/fixtures/en.wav", import.meta.url)
);

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: true,
    timeout: 30_000,
  },
  projects: [
    {
      name: "chromium",
      testIgnore: "**/live-captions.spec.js",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
        },
      },
    },
    {
      // A separate project: its fake mic plays back a real WAV file instead
      // of the default silent/synthetic signal, so it can't share a browser
      // (and launch args are process-level, not per-context) with the rest
      // of the suite above, which never needs a caption to actually arrive.
      name: "chromium-live-caption-audio",
      testMatch: "**/live-captions.spec.js",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: [
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            `--use-file-for-fake-audio-capture=${liveCaptionAudioFixture}`,
          ],
        },
      },
    },
  ],
});
