"""Whisper-vs-Sarvam accuracy study.

Runs faster-whisper, and Sarvam when SARVAM_API_KEY is set, over the same
audio clips and reports each engine's Word Error Rate (jiwer) against a
known reference transcript -- the Week 8 measurement this project tracks
engine choice by, not a one-off benchmark run just for this change.

Usage:
    python scripts/accuracy_study.py scripts/accuracy_manifest.json

The manifest is a JSON list of test cases:
    {"label": "...", "audio": "path/to.wav", "language": "en"|"hi"|"hinglish",
     "reference": "the ground-truth transcript",
     "references": {"sarvam": "an engine-specific override, see below"}}
Audio paths are resolved relative to the manifest file itself, so the
manifest works the same run from captions/ or from scripts/. Audio must be
16-bit mono PCM WAV (afconvert -f WAVE -d LEI16@16000 -c 1 ...), matching
what agent.py itself feeds these engines (see frame_to_float32).

For Hinglish, "reference" and an engine's actual output can legitimately
disagree on SCRIPT rather than on words: Sarvam's codemix mode writes
English loanwords in Latin script within an otherwise-Devanagari sentence
("...meeting mein...") by design (see SarvamEngine's docstring), while
Whisper's multilingual model, lacking that mode, renders everything in
Devanagari ("...मीटिंग में...") -- a single all-Devanagari reference would
count every one of Sarvam's correctly-transcribed loanwords as wrong,
understating its real accuracy. Rather than trying to normalize scripts
before scoring (its own source of error for mixed text), the optional
per-case "references" map lets you give Sarvam its own reference matching
its actual output convention; any engine without an entry there falls back
to the plain "reference" field.

KNOWN LIMITATION of the bundled scripts/accuracy_manifest.json: it has 3
clips (1 per language), all synthetic (macOS `say`, not a real speaker), so
its numbers only prove this script's scoring logic works end-to-end -- they
are NOT a trustworthy accuracy measurement and shouldn't be quoted as one.
docs/architecture.md's own target for a real study is ~30 short clips per
language, hand-transcribed, from real speakers (including Indian-accented
English and natural Hindi/Hinglish) -- synthetic TTS audio is unusually
clean (no accent, no background noise, no disfluency) and makes every
engine look better than it will on real calls. Building that real dataset
needs actual recordings, which this script can't generate on its own;
swap in your own manifest pointing at real audio once you have one.
"""

import argparse
import asyncio
import json
import os
import sys
import wave
from pathlib import Path

import jiwer
import numpy as np
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engines.sarvam_engine import SarvamEngine
from engines.whisper_engine import WhisperEngine, load_english_model, load_multilingual_model

# Transcription style varies in ways that aren't real errors -- capitalization,
# a trailing "." vs Devanagari's "।", double spaces -- so both reference and
# hypothesis go through the same normalization before WER is computed.
NORMALIZE = jiwer.Compose(
    [
        jiwer.ToLowerCase(),
        jiwer.SubstituteRegexes({"।": " "}),
        jiwer.RemovePunctuation(),
        jiwer.RemoveMultipleSpaces(),
        jiwer.Strip(),
        jiwer.ReduceToListOfListOfWords(),
    ]
)


def load_wav_as_float32(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as w:
        if w.getsampwidth() != 2:
            raise ValueError(f"{path}: expected 16-bit PCM, got {w.getsampwidth() * 8}-bit")
        sample_rate = w.getframerate()
        pcm16 = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
        if w.getnchannels() == 2:
            pcm16 = pcm16.reshape(-1, 2).mean(axis=1).astype(np.int16)
    return pcm16.astype(np.float32) / 32768.0, sample_rate


def word_error_rate(reference: str, hypothesis: str) -> float:
    if not hypothesis.strip():
        return 1.0
    return jiwer.wer(reference, hypothesis, reference_transform=NORMALIZE, hypothesis_transform=NORMALIZE)


async def transcribe_case(case: dict, whisper_en: WhisperEngine, whisper_multi: WhisperEngine, sarvam: SarvamEngine | None, manifest_dir: Path) -> dict:
    samples, sample_rate = load_wav_as_float32(manifest_dir / case["audio"])
    language = case.get("language", "en")

    whisper_engine = whisper_en if language == "en" else whisper_multi
    results = {"faster_whisper": await whisper_engine.transcribe(samples, sample_rate)}

    # Mirrors EngineRouter: only a configured Sarvam key handles Hindi/
    # Hinglish -- English never goes to Sarvam (see engines/__init__.py).
    if sarvam and language in ("hi", "hinglish"):
        results["sarvam"] = await sarvam.transcribe(samples, sample_rate, language=language)

    return results


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest", type=Path, help="JSON manifest of {label, audio, language, reference} test cases")
    args = parser.parse_args()

    load_dotenv()
    manifest_dir = args.manifest.resolve().parent
    cases = json.loads(args.manifest.read_text())

    # docs/architecture.md's own target is ~30 clips per language -- warn
    # loudly rather than silently reporting numbers from too small (or
    # all-synthetic) a sample as if they were trustworthy.
    per_language: dict[str, int] = {}
    for case in cases:
        lang = case.get("language", "en")
        per_language[lang] = per_language.get(lang, 0) + 1
    thin_languages = [lang for lang, n in per_language.items() if n < 10]
    if thin_languages:
        print(
            f"WARNING: only {', '.join(f'{per_language[l]} {l}' for l in thin_languages)} clip(s) in this "
            "manifest -- docs/architecture.md's own accuracy-study target is ~30 per language. Treat these "
            "numbers as a smoke test of the scoring logic, not a real accuracy measurement, until you run "
            "this against a larger, real-speech dataset.\n"
        )

    print("Loading Whisper models (base.en + multilingual)...")
    whisper_en = WhisperEngine(load_english_model(), "en")
    whisper_multi = WhisperEngine(load_multilingual_model(), "hi")

    sarvam_key = os.environ.get("SARVAM_API_KEY", "").strip()
    sarvam = SarvamEngine(sarvam_key) if sarvam_key else None
    if not sarvam:
        print("SARVAM_API_KEY not set -- Hindi/Hinglish cases will only run through faster-whisper.\n")

    rows = []
    for case in cases:
        label = case.get("label", case["audio"])
        print(f"--- {label} ({case.get('language', 'en')}) ---")
        print(f"  reference:     {case['reference']!r}")
        references = case.get("references", {})
        for engine_name, override in references.items():
            print(f"  reference[{engine_name}]: {override!r}")
        transcripts = await transcribe_case(case, whisper_en, whisper_multi, sarvam, manifest_dir)
        for engine_name, text in transcripts.items():
            reference = references.get(engine_name, case["reference"])
            error = word_error_rate(reference, text)
            print(f"  {engine_name:14s} wer={error:.3f}  {text!r}")
            rows.append({"case": label, "engine": engine_name, "wer": error})
        print()

    if rows:
        print("=== Average WER by engine ===")
        by_engine: dict[str, list[float]] = {}
        for row in rows:
            by_engine.setdefault(row["engine"], []).append(row["wer"])
        for engine_name, errors in by_engine.items():
            n = len(errors)
            print(f"  {engine_name:14s} {sum(errors) / n:.3f}  ({n} case{'s' if n != 1 else ''})")

    if sarvam and sarvam._session:
        await sarvam._session.close()


if __name__ == "__main__":
    asyncio.run(main())
