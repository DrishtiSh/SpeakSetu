import { describe, expect, it } from "vitest";
import { devanagariToLatin, displayCaptionText } from "./transliterate";

describe("devanagariToLatin", () => {
  it("drops the word-final inherent vowel", () => {
    expect(devanagariToLatin("आप")).toBe("aap");
  });

  it("shortens a word-final long aa matra to a single a", () => {
    expect(devanagariToLatin("क्या")).toBe("kya");
  });

  it("romanizes a full greeting sentence", () => {
    expect(devanagariToLatin("आप हैं")).toBe("aap hain");
  });

  it("keeps the inherent vowel mid-word, drops it only word-finally", () => {
    // नमस्ते: न(virama-free, mid-word "a") + म(mid-word "a") + स्ते (conjunct स्+ते)
    expect(devanagariToLatin("नमस्ते")).toBe("namaste");
  });

  it("renders a conjunct (virama) with no vowel between the two consonants", () => {
    expect(devanagariToLatin("स्कूल")).toBe("skool");
  });

  it("maps nukta consonants to their loanword sound", () => {
    expect(devanagariToLatin("ज़रूर")).toBe("zaroor");
  });

  it("keeps the mid-word inherent vowel even across a nukta consonant", () => {
    // Only a word-FINAL inherent vowel is dropped (see the module's own
    // docstring on its schwa-deletion limits) -- ड़ sits mid-word here, so
    // its "a" stays, same as it would for a non-nukta consonant.
    expect(devanagariToLatin("लड़का")).toBe("ladaka");
  });

  it("maps anusvara and candrabindu to n", () => {
    expect(devanagariToLatin("हूँ")).toBe("hoon");
    expect(devanagariToLatin("हिंदी")).toBe("hindee");
  });

  it("maps visarga to h", () => {
    expect(devanagariToLatin("दुःख")).toBe("duhkh");
  });

  it("converts Devanagari digits", () => {
    expect(devanagariToLatin("२०२४")).toBe("2024");
  });

  it("passes through already-Latin text untouched, e.g. Hinglish's English words", () => {
    expect(devanagariToLatin("मुझे office जाना है")).toBe("mujhe office jaana hai");
  });

  it("special-cases om", () => {
    expect(devanagariToLatin("ॐ")).toBe("om");
  });

  it("returns falsy input unchanged instead of throwing", () => {
    expect(devanagariToLatin("")).toBe("");
    expect(devanagariToLatin(null)).toBe(null);
    expect(devanagariToLatin(undefined)).toBe(undefined);
  });

  it("merges retroflex/dental consonant pairs into one casual spelling", () => {
    expect(devanagariToLatin("टमाटर")).toBe("tamaatar");
    expect(devanagariToLatin("तमातर")).toBe("tamaatar");
  });
});

describe("displayCaptionText", () => {
  const text = "आप हैं";

  it("romanizes Hindi when script is latin", () => {
    expect(displayCaptionText(text, "hi", "latin")).toBe("aap hain");
  });

  it("romanizes Hinglish when script is latin", () => {
    expect(displayCaptionText(text, "hinglish", "latin")).toBe("aap hain");
  });

  it("leaves text untouched when script is not latin", () => {
    expect(displayCaptionText(text, "hi", "devanagari")).toBe(text);
    expect(displayCaptionText(text, "hi", undefined)).toBe(text);
  });

  it("leaves English text untouched regardless of script preference", () => {
    expect(displayCaptionText("hello there", "en", "latin")).toBe("hello there");
  });
});
