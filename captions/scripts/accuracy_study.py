"""Whisper-vs-Sarvam accuracy study.

Runs faster-whisper, and Sarvam when SARVAM_API_KEY is set, over the same
audio clips and reports each engine's Word Error Rate (jiwer) against a
known reference transcript -- the Week 8 measurement this project tracks
engine choice by, not a one-off benchmark run just for this change.

Usage:
    python scripts/accuracy_study.py scripts/accuracy_manifest.json

The manifest is a JSON list of test cases:
    {"label": "...", "audio": "path/to.wav", "language": "en"|"hi"|"hinglish",
     "reference": "the ground-truth transcript"}
Audio paths are resolved relative to the manifest file itself, so the
manifest works the same run from captions/ or from scripts/. Audio must be
16-bit mono PCM WAV (afconvert -f WAVE -d LEI16@16000 -c 1 ...), matching
what agent.py itself feeds these engines (see frame_to_float32).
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
        transcripts = await transcribe_case(case, whisper_en, whisper_multi, sarvam, manifest_dir)
        for engine_name, text in transcripts.items():
            error = word_error_rate(case["reference"], text)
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
