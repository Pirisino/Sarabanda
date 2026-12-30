"""Measure the silence at the start of the MP3 files and save it in songs.json as `lead_silence`.

Needs ffmpeg. Run it after adding songs: only those without the field are measured.
The file is edited in place, line by line, so its hand-made layout survives.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import DATA_DIR, SONGS_PATH, Json, SarabandaError, load_json, setup_console, write_text

THRESHOLD_DB = -38
SHORTEST_SECONDS = 0.15
LISTEN_SECONDS = 40
WORKERS = 4


def silence_from_log(log: str) -> float:
    """Seconds of silence at the start, rounded down so that the first note is never cut."""
    found = re.search(r"silence_start: (-?[\d.]+)[\s\S]*?silence_end: ([\d.]+)", log)
    if not found or float(found[1]) > 0.05:
        return 0.0
    return math.floor(float(found[2]) * 10) / 10


def measure(path: Path) -> float:
    if not path.is_file():
        raise SarabandaError(f"MP3 mancante: {path}")
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-t", str(LISTEN_SECONDS), "-i", str(path),
         "-af", f"silencedetect=n={THRESHOLD_DB}dB:d={SHORTEST_SECONDS}", "-f", "null", "-"],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if result.returncode != 0:
        raise SarabandaError(f"ffmpeg non legge {path}: {result.stderr.strip().splitlines()[-1:]}")
    return silence_from_log(result.stderr)


def with_silences(text: str, silences: dict[str, float]) -> str:
    """Add one line per song after its `fast_intro`, leaving everything else as it was."""
    expected = json.loads(text)
    for song in expected["songs"]:
        if song["id"] not in silences:
            continue
        seconds = song["lead_silence"] = silences[song["id"]]
        field = re.compile(
            rf'("id": {re.escape(json.dumps(song["id"], ensure_ascii=False))},[\s\S]*?'
            rf'(\n[ \t]*)"fast_intro": (?:true|false),)'
        )
        text = field.sub(lambda m, s=seconds: f'{m[1]}{m[2]}"lead_silence": {s},', text, count=1)
    if json.loads(text) != expected:
        raise SarabandaError("songs.json ha un formato inatteso: file non modificato")
    return text


def missing_songs(archive: Json) -> list[Json]:
    return [s for s in archive["songs"] if "lead_silence" not in s and s["sources"].get("local_file")]


def main(argv: list[str] | None = None) -> int:
    setup_console()
    parser = argparse.ArgumentParser(description="Misura il silenzio iniziale dei brani nuovi.")
    parser.add_argument("--dry-run", action="store_true", help="mostra le misure senza scrivere")
    args = parser.parse_args(argv)
    try:
        songs = missing_songs(load_json(SONGS_PATH))
        if not songs:
            print("Tutti i brani sono già misurati.")
            return 0
        if shutil.which("ffmpeg") is None:
            raise SarabandaError("ffmpeg non trovato: installalo o aggiungilo al PATH")
        with ThreadPoolExecutor(WORKERS) as pool:
            values = pool.map(lambda s: measure(DATA_DIR / s["sources"]["local_file"]), songs)
            silences = {song["id"]: value for song, value in zip(songs, values)}
        if not args.dry_run:
            write_text(SONGS_PATH, with_silences(SONGS_PATH.read_text(encoding="utf-8"), silences))
    except SarabandaError as exc:
        print(f"Errore: {exc}", file=sys.stderr)
        return 1
    print(f"Brani misurati: {len(silences)}" + (" (prova, nessun file scritto)" if args.dry_run else ""))
    for song_id, seconds in sorted(silences.items(), key=lambda item: -item[1]):
        if seconds >= 1:
            print(f"  {seconds:5.1f} s  {song_id}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
