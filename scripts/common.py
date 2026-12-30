"""Shared helpers: paths, JSON I/O and cue selection rules."""

from __future__ import annotations

import json
import os
import sys
from itertools import combinations
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
MATCHES_DIR = ROOT / "matches"
SONGS_PATH = DATA_DIR / "songs.json"
CUES_PATCH_PATH = DATA_DIR / "cues_patch.json"
HISTORY_PATH = DATA_DIR / "history.json"

SCHEMA_VERSION = "1.1"
# Match files change more often than the archive: the console accepts only this version.
MATCH_SCHEMA_VERSION = "1.2"
ROUND_IDS = ("warmup", "blind_verse", "hit_parade", "auction", "7x30", "tiebreak")
ANY_ROUND = "any"
# Rounds that also play the song from its best known point, like the first one.
WARMUP_LIKE = ("guess", "auction")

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


INSTRUMENTAL_TAG = "strumentale"
BLIND_ROUND = "blind_verse"


def virtual_cue(start_at: float = 0.0) -> Json:
    """Cue used for songs that have none: play from the beginning."""
    return {
        "id": "virtual",
        "label": "Inizio brano",
        "rounds": [ANY_ROUND],
        "difficulty": 1,
        "start_at": start_at,
        "pause_at": None,
        "blind_verse": None,
        "note": "",
        "calibrated": False,
    }


def _first_cue(song: Json) -> Json:
    return virtual_cue(song.get("lead_silence") or 0.0)


def song_cues(song: Json) -> list[Json]:
    """Cues of the song. Those never checked by ear skip the silence at the start of the file."""
    lead = song.get("lead_silence") or 0.0
    return [
        c if c.get("calibrated") or c["start_at"] >= lead or (c.get("pause_at") or lead + 1) <= lead
        else {**c, "start_at": lead}
        for c in song["cues"]
    ] or [_first_cue(song)]


def is_blind_only(cue: Json) -> bool:
    """Cues made for the blind verse alone: the other rounds must not play them."""
    return all(r == BLIND_ROUND for r in cue["rounds"])


def cues_for_round(song: Json, round_id: str) -> list[Json]:
    """Cues of the song that can be played in the given round."""
    cues = song_cues(song)
    if round_id == BLIND_ROUND:
        if INSTRUMENTAL_TAG in song.get("tags", []):
            return []  # Nothing to sing.
        # The DJ stops the song by hand, so a cue made for this round helps but is not required.
        return [c for c in cues if round_id in c["rounds"]] or cues
    accepted = {round_id, ANY_ROUND, *(("warmup",) if round_id in WARMUP_LIKE else ())}
    matching = [c for c in cues if accepted & set(c["rounds"])]
    if not matching and round_id == "hit_parade":
        # The pair dictates the song, so any non-blind cue is acceptable.
        return [c for c in cues if not is_blind_only(c)] or [_first_cue(song)]
    return matching


def real_link(value: str | None) -> str | None:
    """Return the link, or None when missing or still a placeholder."""
    return None if not value or "PLACEHOLDER" in value else value


def chart_pairs(songs: list[Json]) -> list[tuple[Json, Json]]:
    """Every couple of songs ranked in the chart of the same year, the better placed first."""
    ranked = sorted((s for s in songs if s.get("chart")), key=lambda s: s["chart"]["position"])
    return [(a, b) for a, b in combinations(ranked, 2) if a["chart"]["year"] == b["chart"]["year"]]


def in_theme(song: Json, theme: Json) -> bool:
    """A song belongs to a theme by year, by genre or by tag: one is enough."""
    first, last = theme.get("years") or (1, 0)
    return (
        first <= song["year"] <= last
        or song["genre"] in theme.get("genres", [])
        or not set(theme.get("tags", [])).isdisjoint(song.get("tags", []))
    )


def filter_songs(songs: list[Json], themes: Json, chosen: list[str]) -> list[Json]:
    """Songs of the chosen themes: any theme of a group will do, but every group must agree."""
    unknown = [theme_id for theme_id in chosen if theme_id not in themes]
    if unknown:
        raise SarabandaError(f"Temi sconosciuti: {', '.join(unknown)}")
    groups: dict[str, list[Json]] = {}
    for theme_id in chosen:
        groups.setdefault(themes[theme_id]["group"], []).append(themes[theme_id])
    return [
        song for song in songs
        if all(any(in_theme(song, theme) for theme in group) for group in groups.values())
    ]
