// Character-level Devanagari -> Latin-script romanization, not phonetic
// NLP: it maps each character/matra independently rather than running a
// real schwa-deletion algorithm, so it won't get every word's casual
// spelling exactly right (Hindi's schwa-dropping rules are genuinely
// context-sensitive and word-specific). It aims for the common, casual
// Hinglish-texting style readers actually expect -- lowercase, "aa"/"ee"/
// "oo" for long vowels, "n" for anusvara, no capitals or ITRANS punctuation
// like "~N"/".N" -- and specifically drops a bare word-final inherent vowel
// and shortens a word-final long "ा" (aa) matra to a single "a", which
// together are enough to turn "आप हैं" into "aap hain" and "क्या" into
// "kya" rather than the stiffer "Apa haiM"/"kyaa" a strict per-character
// mapping would produce. This is the client-side, self-hosted-friendly
// fallback for viewers who want Latin-script captions/transcript text when
// the speaker's engine produced Devanagari -- Sarvam's own "codemix" mode
// already reads naturally and isn't run through this at all (see
// captions/engines/sarvam_engine.py).

const INDEPENDENT_VOWELS = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
  "ऋ": "ri", "ॠ": "ri", "ऌ": "li", "ॡ": "li",
  "ऎ": "e", "ए": "e", "ऐ": "ai", "ऒ": "o", "ओ": "o", "औ": "au",
};

const VOWEL_MATRAS = {
  "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
  "ृ": "ri", "ॄ": "ri", "ॢ": "li", "ॣ": "li",
  "ॆ": "e", "े": "e", "ै": "ai", "ॊ": "o", "ो": "o", "ौ": "au",
};
const AA_MATRA = "ा";

// Casual Hinglish spelling rarely distinguishes retroflex from dental
// (ट/त both "t", ड/द both "d", ष/श both "sh") the way a formal
// transliteration scheme does -- readers expect the common spelling, not
// the linguistically precise one.
const CONSONANTS = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h", "ळ": "l",
};

// Nukta (dotted) consonants are mostly Urdu/Persian-origin loanword sounds
// -- but, unlike every other row above, Unicode has no single precomposed
// codepoint for them: "ज़" is the base "ज" (U+091C) followed by a separate
// combining nukta sign (U+093C), two codepoints long. Keyed by the BASE
// consonant here; handled as a lookahead in the loop below, not as a plain
// CONSONANTS entry (which single-character iteration would never match).
// "z" and "f" are kept distinct (very standard even casually, e.g.
// "zaroor", "film"); the rarer ones just reuse their base consonant's
// casual spelling, matching the retroflex/dental merge above.
const NUKTA = "़"; // U+093C
const NUKTA_CONSONANTS = {
  "क": "k", "ख": "kh", "ग": "g", "ज": "z",
  "ड": "d", "ढ": "dh", "फ": "f", "य": "y",
};

const VIRAMA = "्";
const ANUSVARA = "ं";
const VISARGA = "ः";
const CANDRABINDU = "ँ";
const DIGITS = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };

// Whether `ch` continues the current Devanagari word -- used to decide
// whether a vowel sitting right before it is actually at a word boundary
// (space, punctuation, digits, Latin text, or end of string all count as
// "not continuing the word").
function isDevanagari(ch) {
  return (
    ch !== undefined &&
    (CONSONANTS[ch] !== undefined ||
      INDEPENDENT_VOWELS[ch] !== undefined ||
      VOWEL_MATRAS[ch] !== undefined ||
      ch === NUKTA ||
      ch === VIRAMA ||
      ch === ANUSVARA ||
      ch === VISARGA ||
      ch === CANDRABINDU)
  );
}

export function devanagariToLatin(text) {
  if (!text) return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "ॐ") {
      out += "om";
      continue;
    }
    if (CONSONANTS[ch]) {
      let sound = CONSONANTS[ch];
      let pos = i; // last index consumed so far for this consonant
      if (text[pos + 1] === NUKTA && NUKTA_CONSONANTS[ch]) {
        sound = NUKTA_CONSONANTS[ch];
        pos++;
      }
      const next = text[pos + 1];
      if (next === VIRAMA) {
        out += sound; // conjunct: no inherent vowel, no visible virama
        i = pos + 1;
      } else if (next && VOWEL_MATRAS[next]) {
        const wordEnds = !isDevanagari(text[pos + 2]);
        // Shorten a word-final long "aa" matra to a single "a" -- without
        // this, "क्या" (kyaa under a strict mapping) wouldn't match the
        // casual "kya" readers expect.
        const vowel = next === AA_MATRA && wordEnds ? "a" : VOWEL_MATRAS[next];
        out += sound + vowel;
        i = pos + 1;
      } else {
        // Inherent vowel -- dropped entirely at the end of a word (the
        // schwa Hindi speakers don't actually say), kept mid-word.
        const wordEnds = !isDevanagari(text[pos + 1]);
        out += sound + (wordEnds ? "" : "a");
        i = pos;
      }
      continue;
    }
    if (INDEPENDENT_VOWELS[ch]) {
      out += INDEPENDENT_VOWELS[ch];
      continue;
    }
    if (ch === ANUSVARA || ch === CANDRABINDU) {
      out += "n";
    } else if (ch === VISARGA) {
      out += "h";
    } else if (DIGITS[ch]) {
      out += DIGITS[ch];
    } else {
      out += ch; // punctuation, spaces, already-Latin text (e.g. Hinglish's English words), etc.
    }
  }
  return out;
}

// Applies devanagariToLatin only where it's actually relevant: a no-op for
// English text, and for anyone who hasn't chosen "latin" as their caption
// script (caption_settings.script — see Account.jsx).
export function displayCaptionText(text, lang, script) {
  if (script !== "latin" || (lang !== "hi" && lang !== "hinglish")) return text;
  return devanagariToLatin(text);
}
