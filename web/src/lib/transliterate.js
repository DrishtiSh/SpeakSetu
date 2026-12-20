// Character-level Devanagari -> Latin-script romanization (ITRANS-style),
// not phonetic NLP: it maps each character/matra independently and doesn't
// apply Hindi's implicit schwa-deletion, so a word like "आप" (spoken "aap")
// comes out "Apa" rather than the colloquial spelling. Verified against the
// Python `indic_transliteration` library's ITRANS output across consonants,
// conjuncts/virama, matras, nukta loanword consonants, and anusvara/
// visarga/candrabindu. This is the client-side, self-hosted-friendly
// fallback for viewers who want Latin-script captions/transcript text when
// the speaker's engine produced Devanagari — Sarvam's own "codemix" mode
// already reads naturally and isn't run through this at all (see
// captions/engines/sarvam_engine.py).

const INDEPENDENT_VOWELS = {
  "अ": "a", "आ": "A", "इ": "i", "ई": "I", "उ": "u", "ऊ": "U",
  "ऋ": "RRi", "ॠ": "RRI", "ऌ": "LLi", "ॡ": "LLI",
  "ऎ": "e", "ए": "e", "ऐ": "ai", "ऒ": "o", "ओ": "o", "औ": "au",
};

const VOWEL_MATRAS = {
  "ा": "A", "ि": "i", "ी": "I", "ु": "u", "ू": "U",
  "ृ": "RRi", "ॄ": "RRI", "ॢ": "LLi", "ॣ": "LLI",
  "ॆ": "e", "े": "e", "ै": "ai", "ॊ": "o", "ो": "o", "ौ": "au",
};

const CONSONANTS = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "~N",
  "च": "ch", "छ": "Ch", "ज": "j", "झ": "jh", "ञ": "~n",
  "ट": "T", "ठ": "Th", "ड": "D", "ढ": "Dh", "ण": "N",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "व": "v",
  "श": "sh", "ष": "Sh", "स": "s", "ह": "h", "ळ": "L",
};

// Nukta (dotted) consonants are mostly Urdu/Persian-origin loanword sounds
// -- but, unlike every other row above, Unicode has no single precomposed
// codepoint for them: "ज़" is the base "ज" (U+091C) followed by a separate
// combining nukta sign (U+093C), two codepoints long. Keyed by the BASE
// consonant here; handled as a lookahead in the loop below, not as a plain
// CONSONANTS entry (which single-character iteration would never match).
const NUKTA = "़"; // U+093C
const NUKTA_CONSONANTS = {
  "क": "q", "ख": "K", "ग": "G", "ज": "z",
  "ड": ".D", "ढ": ".Dh", "फ": "f", "य": "Y",
};

const VIRAMA = "्";
const ANUSVARA = "ं";
const VISARGA = "ः";
const CANDRABINDU = "ँ";
const DIGITS = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };

export function devanagariToLatin(text) {
  if (!text) return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "ॐ") {
      out += "OM";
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
        out += sound + VOWEL_MATRAS[next];
        i = pos + 1;
      } else {
        out += sound + "a"; // inherent vowel
        i = pos;
      }
      continue;
    }
    if (INDEPENDENT_VOWELS[ch]) {
      out += INDEPENDENT_VOWELS[ch];
      continue;
    }
    if (ch === ANUSVARA) {
      out += "M";
    } else if (ch === VISARGA) {
      out += "H";
    } else if (ch === CANDRABINDU) {
      out += ".N";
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
