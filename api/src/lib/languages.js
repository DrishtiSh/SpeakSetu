// Single source of truth for which spoken languages the app accepts —
// previously duplicated as four separate hardcoded ["en", "hi"] lists
// (auth.js, routes/account.js, sockets/index.js twice), which is exactly
// how "hinglish" could end up accepted in one validator and silently
// rejected (falling back to "en") in another.
export const SPOKEN_LANGUAGES = ["en", "hi", "hinglish"];

// How a viewer wants Hindi/Hinglish captions and transcript text rendered.
// Purely a client-side display preference (web/src/lib/transliterate.js) —
// the server always stores/transmits the native script the engine produced.
export const CAPTION_SCRIPTS = ["devanagari", "latin"];
