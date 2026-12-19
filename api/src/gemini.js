// Post-call summaries via Gemini's REST API directly (no SDK dependency —
// it's a single POST). Optional like outbound email (mailer.js): a
// self-hosted deployment may not have a Gemini key, and a call still works
// fine without a summary, it just won't have one.
// gemini-2.0-flash was retired by Google on 2026-06-01; gemini-3.5-flash is
// its suggested replacement.
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash";

export function isGeminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

const PROMPT_PREFIX = `You are summarizing a transcript of a video call. The transcript below combines chat messages, typed-speech messages, and live captions of what participants said out loud, in chronological order. Captions come from automatic speech-to-text and can contain occasional mistakes (wrong words, names, or numbers) — weigh them accordingly.

Write a concise summary (3-6 sentences) of what was discussed, and list any clear action items as short, actionable bullet points. If there's nothing substantive to summarize, say so plainly in the summary and leave action items empty.

Respond with ONLY valid JSON, no markdown fences, in exactly this shape:
{"summary": "...", "actionItems": ["...", "..."]}

Transcript:
`;

// Returns { summary, actionItems } or null if summarization isn't
// configured or the call to Gemini fails — callers should treat null as "no
// summary available," not an error to surface to anyone.
export async function summarizeTranscript(transcriptText) {
  if (!isGeminiConfigured()) return null;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: PROMPT_PREFIX + transcriptText }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      }
    );
    if (!res.ok) {
      console.error(`[gemini] API error ${res.status}: ${await res.text()}`);
      return null;
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;

    const parsed = JSON.parse(text);
    if (typeof parsed.summary !== "string") return null;
    return {
      summary: parsed.summary,
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.filter((x) => typeof x === "string") : [],
    };
  } catch (err) {
    console.error("[gemini] summarization failed:", err.message);
    return null;
  }
}
