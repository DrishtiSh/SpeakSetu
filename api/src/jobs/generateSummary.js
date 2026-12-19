import { pool } from "../db/pool.js";
import { summarizeTranscript, isGeminiConfigured } from "../gemini.js";

// Builds a plain-text transcript from this call's chat + typed-speech
// messages and asks Gemini to summarize it, once, right after the call
// ends. Skipped entirely if Gemini isn't configured, there's already a
// summary (a call can end via handleEndCall or the LiveKit webhook — both
// call this, so this guards against generating it twice), or no one said
// anything — matches mailer.js's "feature degrades gracefully without this
// optional config" pattern.
export async function generateSummaryForRoom(roomId) {
  if (!isGeminiConfigured()) return;

  const { rowCount: alreadyHas } = await pool.query("SELECT 1 FROM summaries WHERE room_id = $1", [roomId]);
  if (alreadyHas > 0) return;

  const { rows: messages } = await pool.query(
    `SELECT u.display_name AS "displayName", m.text
     FROM messages m JOIN users u ON u.id = m.user_id
     WHERE m.room_id = $1 ORDER BY m.created_at ASC`,
    [roomId]
  );
  if (messages.length === 0) return;

  const transcriptText = messages.map((m) => `${m.displayName}: ${m.text}`).join("\n");
  const result = await summarizeTranscript(transcriptText);
  if (!result) return;

  await pool.query(
    `INSERT INTO summaries (room_id, summary, action_items, model) VALUES ($1, $2, $3, $4)
     ON CONFLICT (room_id) DO NOTHING`,
    [roomId, result.summary, JSON.stringify(result.actionItems), process.env.GEMINI_MODEL ?? "gemini-2.0-flash"]
  );
  console.log(`[generateSummary] saved summary for room ${roomId}`);
}
