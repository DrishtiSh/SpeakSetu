"""Builds a real-speech accuracy dataset for accuracy_study.py.

Downloads public, human-transcribed speech -- no synthetic audio -- picks
about CLIPS_PER_LANGUAGE short clips per language, converts each to the
16 kHz mono 16-bit WAV that accuracy_study.py expects, and writes
scripts/real_accuracy_manifest.json pointing at them.

  English (Indian accents)  Svarah, AI4Bharat           CC BY 4.0     (Hugging Face, gated)
  Hindi                     FLEURS hi_in, Google        CC BY 4.0     (Hugging Face)
  Hinglish (code-mixed)     MUCS 2021 Hindi-English     CC BY-SA 4.0  (OpenSLR 104)

Before running:
  1. Accept Svarah's terms at https://huggingface.co/datasets/ai4bharat/Svarah
  2. Log in on this machine:  hf auth login   (a Read token is enough)

Usage (from captions/, with the venv active):
    pip install -r requirements-study.txt
    python scripts/fetch_accuracy_dataset.py

Downloads (about 1.5 GB, mostly MUCS's 443 MB archive and Svarah's parquet
shard) are cached in scripts/.cache/, so re-running is quick. Delete that
folder afterwards to get the space back -- the clips in scripts/real_data/
are all accuracy_study.py needs. Both folders are git-ignored.

Selection is deterministic (fixed seed), so re-running picks the same
clips and results stay comparable between runs.
"""

import argparse
import io
import json
import random
import re
import shutil
import sys
import tarfile
import urllib.request
import wave
from collections import defaultdict
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
CACHE = HERE / ".cache"
OUT = HERE / "real_data"
MANIFEST = HERE / "real_accuracy_manifest.json"

SAMPLE_RATE = 16000
CLIPS_PER_LANGUAGE = 30
MIN_SECONDS = 3.0
MAX_SECONDS = 12.0  # short, caption-sized phrases; also keeps Sarvam well under its 30 s limit
SEED = 1234

MUCS_URLS = [
    "https://www.openslr.org/resources/104/Hindi-English_test.tar.gz",
    "https://us.openslr.org/resources/104/Hindi-English_test.tar.gz",
    "https://openslr.elda.org/resources/104/Hindi-English_test.tar.gz",
]

DEVANAGARI = re.compile(r"[\u0900-\u097F]")
LATIN = re.compile(r"[A-Za-z]")
# Kaldi-style annotation tags that some corpora leave in transcripts
# (<noise>, [laughter], <unk>, ...) -- not words anyone said.
TAGS = re.compile(r"<[^>]*>|\[[^\]]*\]")


def log(msg):
    print(msg, flush=True)


# ---------------------------------------------------------------- audio io


def decode_to_16k(source) -> np.ndarray:
    """Any audio PyAV can read (wav, flac, mp3; a path or raw bytes) ->
    16 kHz mono float32. PyAV is already installed as a faster-whisper
    dependency, so this needs no separate ffmpeg install."""
    import av

    if isinstance(source, (bytes, bytearray)):
        source = io.BytesIO(source)
    resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
    chunks = []
    with av.open(source, mode="r") as container:
        stream = container.streams.audio[0]
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):  # flush what the resampler buffered
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def write_wav(path: Path, samples: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm16 = np.clip(samples * 32768.0, -32768, 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm16.tobytes())


def clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", TAGS.sub(" ", text or "")).strip()


def safe_name(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "_", text)[:80].strip("_") or "clip"


def spread_pick(candidates: list[dict], group_key: str, n: int, rng: random.Random) -> list[dict]:
    """Round-robin across groups (speakers, recordings, native languages)
    so the sample isn't dominated by whoever has the most clips."""
    groups = defaultdict(list)
    for c in candidates:
        groups[c.get(group_key) or "?"].append(c)
    for items in groups.values():
        rng.shuffle(items)
    order = sorted(groups)
    rng.shuffle(order)
    picked = []
    while len(picked) < n and any(groups[g] for g in order):
        for g in order:
            if groups[g] and len(picked) < n:
                picked.append(groups[g].pop())
    return picked


# ---------------------------------------------------------------- parquet helpers


def parquet_rows(path: Path, columns: list[str]):
    import pyarrow.parquet as pq

    pf = pq.ParquetFile(path)
    available = set(pf.schema_arrow.names)
    wanted = [c for c in columns if c in available]
    for batch in pf.iter_batches(columns=wanted, batch_size=256):
        yield from batch.to_pylist()


def audio_from_cell(cell) -> np.ndarray:
    """A Hugging Face Audio column, as stored in parquet: usually
    {"bytes": ..., "path": ...}, occasionally {"array": [...], "sampling_rate": n}."""
    if isinstance(cell, dict):
        if cell.get("bytes"):
            return decode_to_16k(cell["bytes"])
        if cell.get("array") is not None:
            samples = np.asarray(cell["array"], dtype=np.float32)
            rate = cell.get("sampling_rate") or SAMPLE_RATE
            if rate != SAMPLE_RATE:
                raise ValueError(f"unexpected sample rate {rate} in inline audio array")
            return samples
    if isinstance(cell, (bytes, bytearray)):
        return decode_to_16k(cell)
    raise ValueError(f"unrecognized audio cell: {type(cell).__name__}")


def hf_files(repo_id: str) -> list[str]:
    from huggingface_hub import HfApi

    return HfApi().list_repo_files(repo_id, repo_type="dataset")


def hf_download(repo_id: str, filename: str) -> Path:
    from huggingface_hub import hf_hub_download

    return Path(hf_hub_download(repo_id, filename, repo_type="dataset", cache_dir=str(CACHE / "hf")))


# ---------------------------------------------------------------- English: Svarah


def build_english(rng: random.Random) -> list[dict]:
    repo = "ai4bharat/Svarah"
    log(f"\n[en] Svarah ({repo})")
    try:
        shards = sorted(f for f in hf_files(repo) if f.endswith(".parquet"))
    except Exception as err:  # gated repo without access, not logged in, offline...
        raise SystemExit(
            f"\nCouldn't list {repo}: {err}\n"
            "Accept its terms at https://huggingface.co/datasets/ai4bharat/Svarah, "
            "then run `hf auth login` and try again."
        )
    if not shards:
        raise SystemExit(f"No parquet files found in {repo}.")

    candidates = []
    for shard in shards:
        log(f"  downloading {shard} ...")
        path = hf_download(repo, shard)
        for row in parquet_rows(path, ["audio_filepath", "duration", "text", "primary_language", "gender"]):
            text = clean_text(row.get("text"))
            dur = row.get("duration") or 0
            if text and MIN_SECONDS <= dur <= MAX_SECONDS:
                candidates.append({"row": row, "text": text, "group": row.get("primary_language"), "duration": dur})
        # One shard already holds thousands of clips from many speakers --
        # only fetch more if it somehow didn't give enough.
        if len(candidates) >= CLIPS_PER_LANGUAGE * 5:
            break
    log(f"  {len(candidates)} usable clips; picking {CLIPS_PER_LANGUAGE} across native languages")

    cases = []
    for i, c in enumerate(spread_pick(candidates, "group", CLIPS_PER_LANGUAGE, rng)):
        samples = audio_from_cell(c["row"]["audio_filepath"])
        name = f"en_{i:02d}_{safe_name(str(c['group']))}.wav"
        write_wav(OUT / "en" / name, samples)
        cases.append({
            "label": f"svarah-{i:02d}",
            "audio": f"real_data/en/{name}",
            "language": "en",
            "reference": c["text"],
            "source": "Svarah (AI4Bharat), CC BY 4.0",
            "speaker_group": str(c["group"]),
        })
    return cases


# ---------------------------------------------------------------- Hindi: FLEURS


def build_hindi(rng: random.Random) -> list[dict]:
    repo = "google/fleurs"
    log(f"\n[hi] FLEURS hi_in ({repo})")
    files = [f for f in hf_files(repo) if "hi_in" in f]

    parquet = sorted(f for f in files if f.endswith(".parquet") and "test" in f.split("/")[-1])
    if parquet:
        return _hindi_from_parquet(repo, parquet, rng)
    tsv = next((f for f in files if f.endswith("hi_in/test.tsv")), None)
    tar = next((f for f in files if f.endswith("hi_in/audio/test.tar.gz")), None)
    if tsv and tar:
        return _hindi_from_tsv(repo, tsv, tar, rng)
    raise SystemExit(f"Couldn't find FLEURS hi_in test files in {repo} (found {len(files)} hi_in files).")


def _fleurs_case(i: int, sentence_id, text: str, samples: np.ndarray) -> dict:
    name = f"hi_{i:02d}_fleurs_{sentence_id}.wav"
    write_wav(OUT / "hi" / name, samples)
    return {
        "label": f"fleurs-{i:02d}",
        "audio": f"real_data/hi/{name}",
        "language": "hi",
        "reference": text,
        "source": "FLEURS hi_in (Google), CC BY 4.0",
    }


def _hindi_from_tsv(repo: str, tsv_name: str, tar_name: str, rng: random.Random) -> list[dict]:
    log(f"  downloading {tsv_name} ...")
    tsv = hf_download(repo, tsv_name)
    # FLEURS columns: id, file_name, raw_transcription, transcription, tokens, num_samples, gender.
    # Several rows share an id (the same sentence read by different people),
    # so group by id to get distinct sentences rather than one sentence 3x.
    candidates = []
    for line in tsv.read_text(encoding="utf-8").splitlines():
        cols = line.split("\t")
        if len(cols) < 6:
            continue
        sentence_id, file_name, raw = cols[0], cols[1], cols[2]
        try:
            seconds = int(cols[5]) / SAMPLE_RATE
        except ValueError:
            continue
        text = clean_text(raw)
        if text and MIN_SECONDS <= seconds <= MAX_SECONDS:
            candidates.append({"id": sentence_id, "file": file_name, "text": text})
    picked = spread_pick(candidates, "id", CLIPS_PER_LANGUAGE, rng)
    wanted = {c["file"]: c for c in picked}
    log(f"  {len(candidates)} usable clips; picking {len(picked)} distinct sentences")

    log(f"  downloading {tar_name} ...")
    tar_path = hf_download(repo, tar_name)
    found = {}
    with tarfile.open(tar_path, "r:gz") as tar:
        for member in tar:
            base = member.name.rsplit("/", 1)[-1]
            if member.isfile() and base in wanted and base not in found:
                found[base] = decode_to_16k(tar.extractfile(member).read())
                if len(found) == len(wanted):
                    break
    missing = set(wanted) - set(found)
    if missing:
        log(f"  warning: {len(missing)} picked clip(s) weren't in the archive; skipping them")

    cases = []
    for c in picked:
        if c["file"] in found:
            cases.append(_fleurs_case(len(cases), c["id"], c["text"], found[c["file"]]))
    return cases


def _hindi_from_parquet(repo: str, shards: list[str], rng: random.Random) -> list[dict]:
    candidates = []
    for shard in shards:
        log(f"  downloading {shard} ...")
        path = hf_download(repo, shard)
        for row in parquet_rows(path, ["id", "audio", "raw_transcription", "transcription", "num_samples"]):
            text = clean_text(row.get("raw_transcription") or row.get("transcription"))
            seconds = (row.get("num_samples") or 0) / SAMPLE_RATE
            if text and MIN_SECONDS <= seconds <= MAX_SECONDS:
                candidates.append({"id": row.get("id"), "row": row, "text": text})
    picked = spread_pick(candidates, "id", CLIPS_PER_LANGUAGE, rng)
    log(f"  {len(candidates)} usable clips; picking {len(picked)} distinct sentences")
    return [_fleurs_case(i, c["id"], c["text"], audio_from_cell(c["row"]["audio"])) for i, c in enumerate(picked)]


# ---------------------------------------------------------------- Hinglish: MUCS 2021


def download(urls: list[str], dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        log(f"  using cached {dest.name}")
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    last_err = None
    for url in urls:
        try:
            log(f"  downloading {url} ...")
            with urllib.request.urlopen(url, timeout=60) as resp, open(part, "wb") as fh:
                total = int(resp.headers.get("Content-Length") or 0)
                done = 0
                next_report = 0
                while chunk := resp.read(1 << 20):
                    fh.write(chunk)
                    done += len(chunk)
                    if total and done >= next_report:
                        log(f"    {done / 1e6:.0f} / {total / 1e6:.0f} MB")
                        next_report += total // 10 or 1
            if total and done != total:
                raise IOError(f"incomplete download ({done} of {total} bytes)")
            part.rename(dest)
            return dest
        except Exception as err:
            last_err = err
            log(f"    failed: {err}")
    raise SystemExit(f"Couldn't download the MUCS archive from any mirror: {last_err}")


def _read_kaldi_map(path: Path) -> dict[str, str]:
    out = {}
    if path and path.exists():
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            parts = line.strip().split(maxsplit=1)
            if len(parts) == 2:
                out[parts[0]] = parts[1]
    return out


def _wav_seconds(path: Path) -> float | None:
    try:
        with wave.open(str(path), "rb") as w:
            return w.getnframes() / w.getframerate()
    except Exception:
        return None


def build_hinglish(rng: random.Random) -> list[dict]:
    log("\n[hinglish] MUCS 2021 Hindi-English (OpenSLR 104)")
    # A copy downloaded by hand in a browser works too -- put it in
    # scripts/.cache/. Safari often unpacks .tar.gz to a plain .tar, so
    # accept either name.
    manual_tar = CACHE / "Hindi-English_test.tar"
    if manual_tar.exists() and manual_tar.stat().st_size > 0:
        log(f"  using {manual_tar.name} from scripts/.cache/")
        archive = manual_tar
    else:
        archive = download(MUCS_URLS, CACHE / "Hindi-English_test.tar.gz")
    root = CACHE / "mucs"
    if not (root / ".extracted").exists():
        log("  extracting (one time) ...")
        shutil.rmtree(root, ignore_errors=True)
        root.mkdir(parents=True)
        with tarfile.open(archive, "r:*") as tar:  # r:* handles .tar.gz and plain .tar
            tar.extractall(root, filter="data")
        (root / ".extracted").touch()

    # Kaldi layout: a directory with `text` (utt -> transcript), `wav.scp`
    # (recording -> audio file or command), and optionally `segments`
    # (utt -> recording, start, end) when one recording holds many utterances.
    text_files = sorted(p for p in root.rglob("text") if p.is_file())
    if not text_files:
        raise SystemExit(f"No Kaldi `text` file found under {root} -- the archive layout isn't what this script expects.")
    text_file = next((p for p in text_files if (p.parent / "wav.scp").exists()), text_files[0])
    data_dir = text_file.parent
    log(f"  transcripts: {text_file.relative_to(root)}")

    transcripts = _read_kaldi_map(text_file)
    wav_scp = _read_kaldi_map(data_dir / "wav.scp")
    segments = {}
    for utt, rest in _read_kaldi_map(data_dir / "segments").items():
        parts = rest.split()
        if len(parts) >= 3:
            segments[utt] = (parts[0], float(parts[1]), float(parts[2]))

    audio_index = {}
    for p in root.rglob("*"):
        if p.is_file() and p.suffix.lower() in (".wav", ".flac", ".mp3"):
            audio_index.setdefault(p.name, p)
            audio_index.setdefault(p.stem, p)

    def resolve_audio(rec_id: str) -> Path | None:
        entry = wav_scp.get(rec_id, "")
        tokens = [t for t in entry.split() if re.search(r"\.(wav|flac|mp3)$", t, re.I)]
        for token in tokens:
            for base in (data_dir, data_dir.parent, data_dir.parent.parent, root):
                candidate = (base / token).resolve()
                if candidate.exists():
                    return candidate
            name = token.rsplit("/", 1)[-1]
            if name in audio_index:
                return audio_index[name]
        return audio_index.get(rec_id) or audio_index.get(f"{rec_id}.wav")

    candidates = []
    for utt, raw in transcripts.items():
        text = clean_text(raw)
        # Only genuinely code-mixed lines -- some MUCS utterances are pure
        # Hindi or pure English, which isn't what this language bucket tests.
        if not (text and DEVANAGARI.search(text) and LATIN.search(text)):
            continue
        if utt in segments:
            rec, start, end = segments[utt]
        else:
            rec, start, end = utt, 0.0, None
        audio = resolve_audio(rec)
        if audio is None:
            continue
        if end is None:
            end = _wav_seconds(audio)
            if end is None:
                continue
        if MIN_SECONDS <= end - start <= MAX_SECONDS:
            candidates.append({"utt": utt, "rec": rec, "audio": audio, "start": start, "end": end, "text": text})
    if not candidates:
        raise SystemExit("No usable code-mixed MUCS utterances found -- check the extracted archive under scripts/.cache/mucs/.")
    picked = spread_pick(candidates, "rec", CLIPS_PER_LANGUAGE, rng)
    log(f"  {len(candidates)} usable code-mixed clips; picking {len(picked)} across {len({c['rec'] for c in picked})} recordings")

    # MUCS recordings are whole lectures, so decode one recording at a time
    # (in recording order) and drop it before the next -- keeping every
    # decoded lecture around at once can take several GB of memory.
    picked.sort(key=lambda c: (str(c["audio"]), c["start"]))
    current_audio, full = None, None
    cases = []
    for i, c in enumerate(picked):
        if c["audio"] != current_audio:
            current_audio, full = c["audio"], None
            full = decode_to_16k(str(c["audio"]))
        clip = full[int(c["start"] * SAMPLE_RATE): int(c["end"] * SAMPLE_RATE)]
        if clip.size < MIN_SECONDS * SAMPLE_RATE * 0.9:
            continue
        name = f"hinglish_{i:02d}_{safe_name(c['utt'])}.wav"
        write_wav(OUT / "hinglish" / name, clip)
        cases.append({
            "label": f"mucs-{i:02d}",
            "audio": f"real_data/hinglish/{name}",
            "language": "hinglish",
            # MUCS writes English words in Latin and Hindi in Devanagari --
            # the same convention as Sarvam's codemix output. Whisper writes
            # everything in Devanagari, which accuracy_study.py's romanized
            # WER accounts for.
            "reference": c["text"],
            "source": "MUCS 2021 Hindi-English (OpenSLR 104), CC BY-SA 4.0",
        })
    return cases


# ---------------------------------------------------------------- main

ATTRIBUTION = """# Accuracy-study audio: sources and licences

The clips in this folder are excerpts from these public datasets, converted
to 16 kHz mono WAV and trimmed. They're used only to measure caption
accuracy (scripts/accuracy_study.py).

- English: Svarah, AI4Bharat. Javed et al., "Svarah: Evaluating English ASR
  Systems on Indian Accents", Interspeech 2023.
  https://huggingface.co/datasets/ai4bharat/Svarah. Licence: CC BY 4.0.
- Hindi: FLEURS (hi_in), Google. Conneau et al., "FLEURS: Few-shot Learning
  Evaluation of Universal Representations of Speech", 2022.
  https://huggingface.co/datasets/google/fleurs. Licence: CC BY 4.0.
- Hinglish: MUCS 2021 Hindi-English code-switching test set. Diwan et al.,
  "MUCS 2021: Multilingual and Code-Switching ASR Challenges for Low
  Resource Indian Languages", Interspeech 2021. https://openslr.org/104/.
  Licence: CC BY-SA 4.0.

Licences: https://creativecommons.org/licenses/by/4.0/ and
https://creativecommons.org/licenses/by-sa/4.0/
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", choices=["en", "hi", "hinglish"], action="append",
                        help="build just these languages (repeatable); default is all three")
    args = parser.parse_args()
    languages = args.only or ["en", "hi", "hinglish"]
    builders = {"en": build_english, "hi": build_hindi, "hinglish": build_hinglish}

    # Keep any languages not rebuilt this run.
    existing = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else []
    cases = [c for c in existing if c.get("language") not in languages]

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "ATTRIBUTION.md").write_text(ATTRIBUTION)
    for lang in languages:
        shutil.rmtree(OUT / lang, ignore_errors=True)
        built = builders[lang](random.Random(f"{SEED}-{lang}"))
        log(f"  wrote {len(built)} {lang} clips")
        cases.extend(built)
        # Saved after every language, so a run stopped partway (Ctrl+C, a
        # failed download) keeps the languages it already finished.
        MANIFEST.write_text(json.dumps(cases, ensure_ascii=False, indent=2) + "\n")
    counts = defaultdict(int)
    for c in cases:
        counts[c["language"]] += 1
    log(f"\nDone: {dict(counts)} clips -> {MANIFEST.relative_to(HERE.parent)}")
    log("Next: python scripts/accuracy_study.py scripts/real_accuracy_manifest.json")


if __name__ == "__main__":
    sys.exit(main())
