"""Shared helpers: paths, JSON I/O and cue selection rules."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
MATCHES_DIR = ROOT / "matches"
SONGS_PATH = DATA_DIR / "songs.json"
HIT_PARADE_PATH = DATA_DIR / "hit_parade.json"
CUES_PATCH_PATH = DATA_DIR / "cues_patch.json"
HISTORY_PATH = DATA_DIR / "history.json"

SCHEMA_VERSION = "1.1"
ROUND_IDS = ("warmup", "blind_verse", "hit_parade", "cross_genre", "7x30", "tiebreak")
ANY_ROUND = "any"

Json = dict[str, Any]


class SarabandaError(Exception):
    """Expected problem, shown to the user without a traceback."""


def setup_console() -> None:
    """Never crash on characters the Windows console cannot encode."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")


def load_json(path: Path) -> Json:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise SarabandaError(f"File non trovato: {path}") from None
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise SarabandaError(f"JSON non valido in {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise SarabandaError(f"Formato inatteso in {path}: serve un oggetto JSON")
    return data


def write_text(path: Path, text: str) -> None:
    """Write through a temporary file, so a crash never leaves a broken file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def save_json(path: Path, data: Json) -> None:
    write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def virtual_cue() -> Json:
    """Cue used for songs that have none: play from the beginning."""
    return {
        "id": "virtual",
        "label": "Inizio brano",
        "rounds": [ANY_ROUND],
        "difficulty": 1,
        "start_at": 0.0,
        "pause_at": None,
        "blind_verse": None,
        "note": "",
        "calibrated": False,
    }


def song_cues(song: Json) -> list[Json]:
    return song["cues"] or [virtual_cue()]


def cues_for_round(song: Json, round_id: str) -> list[Json]:
    """Cues of the song that can be played in the given round."""
    if round_id == "blind_verse":
        return [
            cue
            for cue in song["cues"]
            if round_id in cue["rounds"]
            and cue.get("blind_verse")
            and cue.get("pause_at") is not None
        ]
    cues = song_cues(song)
    matching = [c for c in cues if round_id in c["rounds"] or ANY_ROUND in c["rounds"]]
    if not matching and round_id == "hit_parade":
        # The pair dictates the song, so any non-blind cue is acceptable.
        return [c for c in cues if not c.get("blind_verse")] or [virtual_cue()]
    return matching


def real_link(value: str | None) -> str | None:
    """Return the link, or None when missing or still a placeholder."""
    return None if not value or "PLACEHOLDER" in value else value


def pair_is_verified(pair: Json) -> bool:
    """A pair has a winner only with two different chart positions."""
    peaks = [pair["song_a"].get("peak"), pair["song_b"].get("peak")]
    valid = all(type(p) is int and p >= 1 for p in peaks)
    return valid and peaks[0] != peaks[1]
