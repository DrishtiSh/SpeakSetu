import { pool } from "../db/pool.js";
import { summarizeTranscript, isGeminiConfigured } from "../gemini.js";

// A caption's final text lands a little after a phrase actually ends (VAD's
// pause threshold, then the Whisper call itself) — generating the summary
// the instant the call ends can race the very last caption(s) being saved.
// Both callers (handleEndCall, the LiveKit webhook) fire right away; this
// function absorbs the wait itself so neither has to know why.
const LAST_CAPTION_GRACE_MS = 5000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Builds a plain-text transcript from this call's chat + typed-speech
// messages and captioned speech, and asks Gemini to summarize it, once,
// right after the call ends. Skipped entirely if Gemini isn't configured,
// there's already a summary (a call can end via handleEndCall or the
// LiveKit webhook — both call this, so this guards against generating it
// twice), or no one said or typed anything — matches mailer.js's "feature
// degrades gracefully without this optional config" pattern.
export async function generateSummaryForRoom(roomId) {
  if (!isGeminiConfigured()) return;

  const { rowCount: alreadyHas } = await pool.query("SELECT 1 FROM summaries WHERE room_id = $1", [roomId]);
  if (alreadyHas > 0) return;

  await sleep(LAST_CAPTION_GRACE_MS);

  // Re-check: handleEndCall and the webhook can both fire for the same call
  // ending, and the sleep above widens the window where both get past the
  // check above before either has inserted a row.
  const { rowCount: raceLost } = await pool.query("SELECT 1 FROM summaries WHERE room_id = $1", [roomId]);
  if (raceLost > 0) return;

  const { rows: messages } = await pool.query(
    `SELECT u.display_name AS "displayName", m.text, m.created_at AS at
     FROM messages m JOIN users u ON u.id = m.user_id
     WHERE m.room_id = $1 ORDER BY m.created_at ASC`,
    [roomId]
  );
  const { rows: captions } = await pool.query(
    `SELECT u.display_name AS "displayName", c.text, c.start_ms
     FROM caption_segments c JOIN users u ON u.id = c.speaker_id
     WHERE c.room_id = $1 ORDER BY c.start_ms ASC`,
    [roomId]
  );
  if (messages.length === 0 && captions.length === 0) return;

  // Captions and chat are stored on different clocks (start_ms vs.
  // created_at) — normalize both to epoch ms so the merged transcript is in
  // actual chronological order, not messages-then-captions.
  const lines = [
    ...messages.map((m) => ({ at: m.at.getTime(), displayName: m.displayName, text: m.text })),
    ...captions.map((c) => ({ at: Number(c.start_ms), displayName: c.displayName, text: c.text })),
  ].sort((a, b) => a.at - b.at);

  const transcriptText = lines.map((l) => `${l.displayName}: ${l.text}`).join("\n");
  const result = await summarizeTranscript(transcriptText);
  if (!result) return;

  await pool.query(
    `INSERT INTO summaries (room_id, summary, action_items, model) VALUES ($1, $2, $3, $4)
     ON CONFLICT (room_id) DO NOTHING`,
    [roomId, result.summary, JSON.stringify(result.actionItems), process.env.GEMINI_MODEL ?? "gemini-3.5-flash"]
  );
  console.log(`[generateSummary] saved summary for room ${roomId}`);
}
