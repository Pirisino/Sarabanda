"""Check the archive before a match. Exit code 1 when there are errors."""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

from common import (
    ANY_ROUND,
    DATA_DIR,
    HIT_PARADE_PATH,
    ROUND_IDS,
    SONGS_PATH,
    Json,
    SarabandaError,
    load_json,
    pair_is_verified,
    real_link,
    setup_console,
)

SONG_FIELDS = ("id", "title", "artist", "genre", "year", "difficulty", "sources", "cues")


def _is_time(value: object) -> bool:
    return type(value) in (int, float) and value >= 0


def cue_errors(cue: Json) -> list[str]:
    errors = []
    start, pause = cue.get("start_at"), cue.get("pause_at")
    if not cue.get("id"):
        errors.append("id mancante")
    if not _is_time(start):
        errors.append("start_at non valido")
    if pause is not None and not _is_time(pause):
        errors.append("pause_at non valido")
    if _is_time(start) and _is_time(pause) and pause <= start:
        errors.append("pause_at deve essere maggiore di start_at")
    rounds = cue.get("rounds")
    if not isinstance(rounds, list) or not rounds:
        errors.append("rounds mancante")
        return errors
    unknown = [r for r in rounds if r not in (*ROUND_IDS, ANY_ROUND)]
    if unknown:
        errors.append(f"manche sconosciute: {unknown}")
    if "blind_verse" in rounds:
        verse = cue.get("blind_verse")
        verse = verse if isinstance(verse, dict) else {}
        if pause is None or not verse.get("stop_after") or not verse.get("next_lyric"):
            errors.append("la Strofa cieca richiede pause_at, stop_after e next_lyric")
    return errors


def pair_errors(pair: object, song_ids: set[str]) -> list[str]:
    if not isinstance(pair, dict):
        return ["non è un oggetto JSON"]
    errors = []
    if not isinstance(pair.get("id"), str):
        errors.append("id mancante")
    if type(pair.get("year")) is not int:
        errors.append("year non valido")
    if not isinstance(pair.get("chart"), str):
        errors.append("chart mancante")
    ids = []
    for side in ("song_a", "song_b"):
        song = pair.get(side)
        song_id = song.get("song_id") if isinstance(song, dict) else None
        if not isinstance(song_id, str):
            errors.append(f"{side} senza song_id")
        elif song_id not in song_ids:
            errors.append(f"brano inesistente {song_id}")
        else:
            ids.append(song_id)
    if len(ids) == 2 and ids[0] == ids[1]:
        errors.append("stesso brano in A e B")
    return errors


def data_errors(archive: Json, hit_parade: Json) -> list[str]:
    """Problems that make a match impossible or broken."""
    errors: list[str] = []
    songs, genres, pairs = archive.get("songs"), archive.get("genres"), hit_parade.get("pairs")
    if not isinstance(songs, list) or not all(isinstance(s, dict) for s in songs):
        errors.append("songs.json: serve la lista 'songs'")
    if not isinstance(genres, dict):
        errors.append("songs.json: serve il dizionario 'genres'")
    if not isinstance(pairs, list):
        errors.append("hit_parade.json: serve la lista 'pairs'")
    if errors:
        return errors

    complete = []
    for i, song in enumerate(songs):
        missing = [f for f in SONG_FIELDS if f not in song]
        if missing:
            errors.append(f"{song.get('id', f'brano {i + 1}')}: campi mancanti {missing}")
        else:
            if not isinstance(song["cues"], list) or not all(isinstance(c, dict) for c in song["cues"]):
                errors.append(f"{song['id']}: cues deve essere una lista di oggetti")
            elif not isinstance(song["sources"], dict):
                errors.append(f"{song['id']}: sources deve essere un oggetto")
            else:
                complete.append(song)

    ids = Counter(s["id"] for s in complete)
    errors += [f"id duplicato: {i}" for i, n in ids.items() if n > 1]

    for song in complete:
        if song["genre"] not in genres:
            errors.append(f"{song['id']}: genere sconosciuto '{song['genre']}'")
        cue_ids = Counter(c.get("id") for c in song["cues"])
        errors += [f"{song['id']}: cue duplicata {i}" for i, n in cue_ids.items() if n > 1]
        for cue in song["cues"]:
            errors += [f"{song['id']}#{cue.get('id')}: {e}" for e in cue_errors(cue)]

    song_ids = {s["id"] for s in complete}
    for i, pair in enumerate(pairs):
        name = pair.get("id") if isinstance(pair, dict) else None
        errors += [f"{name or f'coppia {i + 1}'}: {e}" for e in pair_errors(pair, song_ids)]
    return errors


def validate(archive: Json, hit_parade: Json, data_dir: Path) -> tuple[list[str], list[str]]:
    """Return (errors, warnings). Warnings are checked only on sound data."""
    errors = data_errors(archive, hit_parade)
    warnings: list[str] = []
    if errors:
        return errors, warnings

    songs = archive["songs"]
    rough = []
    for song in songs:
        local = song["sources"].get("local_file")
        if not local or not (data_dir / local).is_file():
            warnings.append(f"{song['id']}: MP3 mancante ({local})")
        rough += [
            f"{song['id']}#{c['id']}" for c in song["cues"]
            if c.get("blind_verse") and not c.get("calibrated")
        ]
    if rough:
        warnings.append(f"Strofa cieca da calibrare ({len(rough)}): {', '.join(rough)}")

    for pair in hit_parade["pairs"]:
        if not pair_is_verified(pair):
            warnings.append(f"{pair['id']}: servono due 'peak' diversi, il vincitore manca")
        elif "da verificare" in pair["chart"]:
            warnings.append(f"{pair['id']}: classifica ancora segnata 'da verificare'")

    linked = sum(bool(real_link(s["sources"].get("spotify_url"))) for s in songs)
    if linked < len(songs):
        warnings.append(f"Link Spotify reali: {linked} su {len(songs)}")

    # Imported here because generate_match imports this module.
    from generate_match import build_rounds, iter_tracks

    try:
        rounds, _ = build_rounds(archive, hit_parade, [], seed=0, allow_unverified=True)
        spare = sum(bool(s.get("active", True)) for s in songs) - len(iter_tracks(rounds))
        if spare < 10:
            warnings.append(f"Archivio al limite: {spare} brani di scorta oltre a una partita")
    except SarabandaError as exc:
        errors.append(str(exc))
    return errors, warnings


def main() -> int:
    setup_console()
    try:
        archive = load_json(SONGS_PATH)
        errors, warnings = validate(archive, load_json(HIT_PARADE_PATH), DATA_DIR)
    except SarabandaError as exc:
        print(f"Errore: {exc}", file=sys.stderr)
        return 1
    print(f"Archivio: {len(archive['songs'])} brani, {len(errors)} errori, {len(warnings)} avvisi")
    for line in errors:
        print(f"  ERRORE  {line}")
    for line in warnings:
        print(f"  avviso  {line}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
