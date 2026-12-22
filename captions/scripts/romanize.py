"""Devanagari -> casual Latin-script romanization, ported line for line from
web/src/lib/transliterate.js so the accuracy study and the app agree on what
"the same words in Latin script" means.

Used by accuracy_study.py for a *script-insensitive* WER: Whisper writes
Hinglish loanwords in Devanagari ("मीटिंग") while Sarvam's codemix mode and
the MUCS references write them in Latin ("meeting"). Romanizing both sides
first means an engine isn't marked wrong just for picking the other script.
It's approximate (see the JS file's comments), so report it next to the
plain WER, never instead of it.
"""

INDEPENDENT_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
    "ऋ": "ri", "ॠ": "ri", "ऌ": "li", "ॡ": "li",
    "ऎ": "e", "ए": "e", "ऐ": "ai", "ऒ": "o", "ओ": "o", "औ": "au",
}
VOWEL_MATRAS = {
    "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
    "ृ": "ri", "ॄ": "ri", "ॢ": "li", "ॣ": "li",
    "ॆ": "e", "े": "e", "ै": "ai", "ॊ": "o", "ो": "o", "ौ": "au",
}
AA_MATRA = "ा"
CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h", "ळ": "l",
}
NUKTA = "़"
NUKTA_CONSONANTS = {"क": "k", "ख": "kh", "ग": "g", "ज": "z", "ड": "d", "ढ": "dh", "फ": "f", "य": "y"}
VIRAMA = "्"
ANUSVARA = "ं"
VISARGA = "ः"
CANDRABINDU = "ँ"
DIGITS = {"०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9"}


def _is_devanagari(ch):
    return ch is not None and (
        ch in CONSONANTS or ch in INDEPENDENT_VOWELS or ch in VOWEL_MATRAS
        or ch in (NUKTA, VIRAMA, ANUSVARA, VISARGA, CANDRABINDU)
    )


def devanagari_to_latin(text):
    if not text:
        return text
    at = lambda k: text[k] if k < len(text) else None  # noqa: E731 -- mirrors JS's out-of-range undefined
    out = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == "ॐ":
            out.append("om")
        elif ch in CONSONANTS:
            sound = CONSONANTS[ch]
            pos = i
            if at(pos + 1) == NUKTA and ch in NUKTA_CONSONANTS:
                sound = NUKTA_CONSONANTS[ch]
                pos += 1
            nxt = at(pos + 1)
            if nxt == VIRAMA:
                out.append(sound)
                i = pos + 1
            elif nxt in VOWEL_MATRAS:
                word_ends = not _is_devanagari(at(pos + 2))
                vowel = "a" if (nxt == AA_MATRA and word_ends) else VOWEL_MATRAS[nxt]
                out.append(sound + vowel)
                i = pos + 1
            else:
                word_ends = not _is_devanagari(at(pos + 1))
                out.append(sound + ("" if word_ends else "a"))
                i = pos
        elif ch in INDEPENDENT_VOWELS:
            out.append(INDEPENDENT_VOWELS[ch])
        elif ch in (ANUSVARA, CANDRABINDU):
            out.append("n")
        elif ch == VISARGA:
            out.append("h")
        elif ch in DIGITS:
            out.append(DIGITS[ch])
        else:
            out.append(ch)
        i += 1
    return "".join(out)
