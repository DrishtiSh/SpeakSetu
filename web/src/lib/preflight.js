// Camera/mic choices made in the lobby's live preview, carried over to the
// call page so it can connect straight in instead of showing a second
// device-setup screen. Session-scoped (not per-room): sticking with your
// last choice of mic/camera across calls in the same browser tab is the
// expected behavior, same as every other video-calling app.
const KEY = "speaksetu_preflight";

export function loadPreflight() {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function savePreflight(choices) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Storage can be unavailable (private browsing, quota) — losing the
    // saved preference just means the next screen falls back to defaults.
  }
}
