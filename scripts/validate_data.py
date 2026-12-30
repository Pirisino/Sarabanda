"""Check the archive before a match. Exit code 1 when there are errors."""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

from common import (
    ANY_ROUND,
    DATA_DIR,
    ROUND_IDS,
    SONGS_PATH,
    Json,
    SarabandaError,
    chart_pairs,
    in_theme,
    load_json,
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


def chart_errors(songs: list[Json]) -> list[str]:
    """`chart` is {"year", "position"}, or null for a song that never entered the chart."""
    errors = []
    taken: dict[tuple[int, int], str] = {}
    for song in songs:
        chart = song.get("chart")
        if chart is None:
            continue
        year, position = (chart.get("year"), chart.get("position")) if isinstance(chart, dict) else (0, 0)
        if type(year) is not int or type(position) is not int or year < 1 or position < 1:
            errors.append(f"{song['id']}: chart richiede year e position interi, oppure null")
            continue
        other = taken.setdefault((year, position), song["id"])
        if other != song["id"]:
            errors.append(f"{song['id']}: stessa posizione di {other} nella classifica {year}")
    return errors


def theme_errors(themes: object, genres: Json) -> list[str]:
    """`themes` are the filters offered by the console for a simple match."""
    if not isinstance(themes, dict):
        return ["songs.json: 'themes' deve essere un dizionario"]
    errors = []
    for theme_id, theme in themes.items():
        where = f"tema {theme_id}"
        if not isinstance(theme, dict) or not all(isinstance(theme.get(f), str) for f in ("label", "group")):
            errors.append(f"{where}: servono label e group")
            continue
        years = theme.get("years")
        if years is not None and not (
            isinstance(years, list) and len(years) == 2 and all(type(y) is int for y in years) and years[0] <= years[1]
        ):
            errors.append(f"{where}: years deve essere [primo anno, ultimo anno]")
        lists = {field: theme.get(field, []) for field in ("genres", "tags")}
        for field, values in lists.items():
            if not isinstance(values, list) or not all(isinstance(v, str) for v in values):
                errors.append(f"{where}: {field} deve essere una lista di testi")
            elif field == "genres":
                errors += [f"{where}: genere sconosciuto '{g}'" for g in values if g not in genres]
        if not years and not any(lists.values()):
            errors.append(f"{where}: serve almeno uno tra years, genres e tags")
    return errors


def data_errors(archive: Json) -> list[str]:
    """Problems that make a match impossible or broken."""
    errors: list[str] = []
    songs, genres = archive.get("songs"), archive.get("genres")
    if not isinstance(songs, list) or not all(isinstance(s, dict) for s in songs):
        errors.append("songs.json: serve la lista 'songs'")
    if not isinstance(genres, dict):
        errors.append("songs.json: serve il dizionario 'genres'")
    if not isinstance(archive.get("chart_source"), str):
        errors.append("songs.json: serve 'chart_source', la fonte unica delle classifiche")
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
        if type(song["year"]) is not int:
            errors.append(f"{song['id']}: year deve essere un numero intero")
        if not _is_time(song.get("lead_silence", 0)):
            errors.append(f"{song['id']}: lead_silence non valido")
        if song["genre"] not in genres:
            errors.append(f"{song['id']}: genere sconosciuto '{song['genre']}'")
        cue_ids = Counter(c.get("id") for c in song["cues"])
        errors += [f"{song['id']}: cue duplicata {i}" for i, n in cue_ids.items() if n > 1]
        for cue in song["cues"]:
            errors += [f"{song['id']}#{cue.get('id')}: {e}" for e in cue_errors(cue)]

    return errors + chart_errors(complete) + theme_errors(archive.get("themes", {}), genres)


def validate(archive: Json, data_dir: Path) -> tuple[list[str], list[str]]:
    """Return (errors, warnings). Warnings are checked only on sound data."""
    errors = data_errors(archive)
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
        warnings.append(f"Strofa cieca, tagli suggeriti non calibrati ({len(rough)}): {', '.join(rough)}")

    unchecked = [s["id"] for s in songs if "chart" not in s]
    if unchecked:
        warnings.append(f"Senza il campo 'chart', fuori da Hit Parade: {', '.join(unchecked)}")
    active = [s for s in songs if s.get("active", True)]
    years = {a["chart"]["year"] for a, _ in chart_pairs(active)}
    if len(years) < 8:
        warnings.append(f"Hit Parade: solo {len(years)} anni con almeno due brani in classifica")

    unmeasured = [s["id"] for s in songs if "lead_silence" not in s]
    if unmeasured:
        warnings.append(
            f"Silenzio iniziale non misurato ({len(unmeasured)}), esegui measure_silence.py: {', '.join(unmeasured)}"
        )

    linked = sum(bool(real_link(s["sources"].get("spotify_url"))) for s in songs)
    if linked < len(songs):
        warnings.append(f"Link Spotify reali: {linked} su {len(songs)}")

    # Imported here because generate_match imports this module.
    from generate_match import MIN_THEMED_SONGS, build_rounds, iter_tracks

    for theme in archive.get("themes", {}).values():
        count = sum(in_theme(s, theme) for s in active)
        if count < MIN_THEMED_SONGS:
            warnings.append(f"Tema {theme['label']}: {count} brani, ne servono almeno {MIN_THEMED_SONGS} per usarlo da solo")

    try:
        rounds, _ = build_rounds(archive, [], seed=0)
        spare = len(active) - len(iter_tracks(rounds))
        if spare < 10:
            warnings.append(f"Archivio al limite: {spare} brani di scorta oltre a una partita")
    except SarabandaError as exc:
        errors.append(str(exc))
    return errors, warnings


def main() -> int:
    setup_console()
    try:
        archive = load_json(SONGS_PATH)
        errors, warnings = validate(archive, DATA_DIR)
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
