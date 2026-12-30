"""Generate a complete match: JSON for the DJ console, printable backup, Spotify URLs."""

from __future__ import annotations

import argparse
import random
import sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from typing import NamedTuple

from common import (
    BLIND_ROUND,
    HISTORY_PATH,
    MATCH_SCHEMA_VERSION,
    MATCHES_DIR,
    SCHEMA_VERSION,
    SONGS_PATH,
    Json,
    SarabandaError,
    chart_pairs,
    cues_for_round,
    filter_songs,
    load_json,
    real_link,
    save_json,
    setup_console,
    song_cues,
    write_text,
)
from validate_data import data_errors

WARMUP_PER_GENRE = 1
BLIND_COUNT = 6
HIT_PARADE_COUNTS = (5, 4)  # Preferred first.
AUCTION_COUNT = 6
# 7x30: one set of songs for each team, up to the largest number of teams.
RUSH_SETS = 6
RUSH_SONGS = 7
TIEBREAK_COUNT = 3
# Simple mode: one long round, about a minute per song.
GUESS_PER_GENRE = 3
GUESS_COUNT = 30
# With filters the round may be shorter, but not a joke.
MIN_THEMED_SONGS = 5 + TIEBREAK_COUNT

MODES = ("full", "simple")


class Sizes(NamedTuple):
    """How much a full match plays: songs, but challenges in Hit Parade and sets in the 7x30."""

    warmup: int
    blind: int
    hit_parade: int
    auction: int
    rush_sets: int

    @property
    def fast(self) -> int:
        """Songs that must be recognised from their first seconds."""
        return self.auction + self.rush_sets * RUSH_SONGS

    @property
    def songs(self) -> int:
        return self.warmup + self.blind + 2 * self.hit_parade + self.fast + TIEBREAK_COUNT


# Full match on some themes, best first: with fewer songs the rounds get shorter.
THEMED_ROUNDS = ((10, 6, 5, 6), (8, 5, 4, 5), (5, 4, 3, 4))
TEAM_COUNTS = range(2, RUSH_SETS + 1)
DEFAULT_TEAMS = 4

# Tightest constraints first: see PROJECT.md, task 1.3. Hit Parade always comes before these.
DRAW_ORDER = ("warmup", "blind_verse", "7x30", "auction", "tiebreak")
# Here songs with a quick intro may be just enough: the rounds that need them go first.
THEMED_DRAW_ORDER = ("7x30", "auction", "blind_verse", "tiebreak", "warmup")

ATTEMPTS = 100
THEMED_ATTEMPTS = 30

# With more chart years than this, ranked songs need no protection from the other rounds.
FEW_CHART_YEARS = 20

ROUND_TITLES = {
    "warmup": "1. Indovina la Canzone",
    "blind_verse": "2. Strofa cieca",
    "hit_parade": "3. Hit Parade",
    "auction": "4. Asta musicale",
    "7x30": "5. Il 7x30",
    "tiebreak": "Spareggio",
    "guess": "Indovina la Canzone",
}


class _Draft:
    """One random attempt at filling every round without repeating a song."""

    def __init__(
        self, songs: list[Json], pairs: list[tuple[Json, Json]], history: list[Json], rng: random.Random
    ) -> None:
        self.songs = {s["id"]: s for s in songs}
        self.available = dict(self.songs)
        self.rng = rng
        # Recency is counted in matches, so songs of the same match tie and get shuffled.
        order = {m: i for i, m in enumerate(dict.fromkeys(e["match"] for e in history))}
        self.cue_last = {e["key"]: order[e["match"]] for e in history}
        self.song_last = {e["key"].split("#")[0]: order[e["match"]] for e in history}
        years = {pair[0]["chart"]["year"] for pair in pairs}
        self.scarce_songs = (
            {song["id"] for pair in pairs for song in pair} if len(years) < FEW_CHART_YEARS else set()
        )

    def is_scarce(self, song_id: str, round_id: str) -> bool:
        """Songs better kept for Hit Parade, the only round that depends on them."""
        return song_id in self.scarce_songs and round_id != "hit_parade"

    def _best_cue(self, song: Json, round_id: str) -> tuple[tuple, Json] | None:
        """Rank: unheard song, then unheard cue, then least recently used cue.

        In the blind verse a calibrated cue wins over the other cues of the same song.
        """
        ranked = []
        for cue in cues_for_round(song, round_id):
            key = f"{song['id']}#{cue['id']}"
            if song["id"] not in self.song_last:
                freshness = (0, 0)
            elif key not in self.cue_last:
                freshness = (1, self.song_last[song["id"]])
            else:
                freshness = (2, self.cue_last[key])
            uncalibrated = round_id == "blind_verse" and not cue.get("calibrated", False)
            scarce = self.is_scarce(song["id"], round_id)
            rank = (freshness[0], scarce, freshness[1], self.rng.random())
            ranked.append((uncalibrated, rank, cue))
        if not ranked:
            return None
        _, rank, cue = min(ranked, key=lambda r: r[:2])
        return rank, cue

    def _genre_counts(self) -> Counter[str]:
        return Counter(s["genre"] for s in self.available.values())

    def take(self, song_id: str, round_id: str, cue: Json | None = None) -> Json:
        song = self.available.pop(song_id)
        if cue is None:
            best = self._best_cue(song, round_id)
            if best is None:
                raise SarabandaError(f"{song_id}: nessuna cue per {ROUND_TITLES[round_id]}")
            cue = best[1]
        return build_track(song, cue)

    def draw(
        self,
        round_id: str,
        count: int,
        genre: str | None = None,
        fast_only: bool = False,
    ) -> list[Json]:
        candidates = []
        for song in self.available.values():
            if genre and song["genre"] != genre:
                continue
            if fast_only and not song.get("fast_intro"):
                continue
            best = self._best_cue(song, round_id)
            if best:
                candidates.append((best[0], song, best[1]))
        candidates.sort(key=lambda c: c[0])

        tracks = [self.take(song["id"], round_id, cue) for _, song, cue in candidates[:count]]
        if len(tracks) < count:
            where = f" (genere {genre})" if genre else ""
            raise SarabandaError(
                f"{ROUND_TITLES[round_id]}{where}: servono {count} brani, "
                f"disponibili {len(tracks)}"
            )
        return tracks


def build_track(song: Json, cue: Json) -> Json:
    """Self-contained track: the console never reads songs.json."""
    sources = song["sources"]
    return {
        "song_id": song["id"],
        "title": song["title"],
        "artist": song["artist"],
        "genre": song["genre"],
        "year": song["year"],
        "difficulty": song["difficulty"],
        "sources": {
            "local_file": sources.get("local_file"),
            "spotify_uri": real_link(sources.get("spotify_uri")),
            "spotify_url": real_link(sources.get("spotify_url")),
            "youtube_url": real_link(sources.get("youtube_url")),
        },
        "cue_id": cue["id"],
        # The chosen cue may be a virtual one, missing from the song itself.
        "cues": song_cues(song) if cue in song_cues(song) else [cue, *song_cues(song)],
    }


def _draw_hit_parade(
    draft: _Draft, pairs: list[tuple[Json, Json]], source: str, count: int, reserve: int
) -> list[Json]:
    """One challenge per year, so an answer never repeats."""
    def heard(pair: tuple[Json, Json]) -> tuple[int, float]:
        return (max(draft.song_last.get(s["id"], -1) for s in pair), draft.rng.random())

    challenges: list[Json] = []
    for pair in sorted(pairs, key=heard):
        if len(challenges) == count:
            break
        year = pair[0]["chart"]["year"]
        ids = {s["id"] for s in pair}
        if year in {c["year"] for c in challenges} or not ids <= draft.available.keys():
            continue
        after = draft._genre_counts()
        after.subtract(s["genre"] for s in pair)
        if any(after[s["genre"]] < reserve for s in pair):
            continue
        winner = draft.rng.choice("ab")
        a, b = pair if winner == "a" else reversed(pair)
        challenges.append(
            {
                "pair_id": f"hp_{year}_{a['id']}_{b['id']}",
                "year": year,
                "chart": source,
                "winner": winner,
                "song_a": {**draft.take(a["id"], "hit_parade"), "peak": a["chart"]["position"]},
                "song_b": {**draft.take(b["id"], "hit_parade"), "peak": b["chart"]["position"]},
            }
        )
    if len(challenges) < count:
        raise SarabandaError(
            f"{ROUND_TITLES['hit_parade']}: servono {count} coppie di brani in classifica "
            f"nello stesso anno, utilizzabili {len(challenges)}"
        )
    return challenges


def _attempt(
    songs: list[Json],
    genres: list[str],
    pairs: list[tuple[Json, Json]],
    chart_source: str,
    history: list[Json],
    sizes: Sizes,
    rng: random.Random,
    themed: bool,
) -> Json:
    draft = _Draft(songs, pairs, history, rng)

    def warmup() -> list[Json]:
        # Themes may cover few genres.
        if themed:
            return draft.draw("warmup", sizes.warmup)
        return [t for g in genres for t in draft.draw("warmup", WARMUP_PER_GENRE, genre=g)]

    draws = {
        "warmup": warmup,
        "blind_verse": lambda: draft.draw("blind_verse", sizes.blind),
        "7x30": lambda: draft.draw("7x30", sizes.rush_sets * RUSH_SONGS, fast_only=True),
        "auction": lambda: draft.draw("auction", sizes.auction, fast_only=True),
        "tiebreak": lambda: draft.draw("tiebreak", TIEBREAK_COUNT),
    }
    reserve = 0 if themed else WARMUP_PER_GENRE
    hit_parade = _draw_hit_parade(draft, pairs, chart_source, sizes.hit_parade, reserve)
    drawn = {round_id: draws[round_id]() for round_id in (THEMED_DRAW_ORDER if themed else DRAW_ORDER)}

    rng.shuffle(drawn["warmup"])
    return {
        "warmup": {"tracks": drawn["warmup"]},
        "blind_verse": {"tracks": drawn["blind_verse"]},
        "hit_parade": {"challenges": hit_parade},
        "auction": {"tracks": drawn["auction"]},
        "7x30": {"sets": _even_sets(drawn["7x30"], sizes.rush_sets, rng)},
        "tiebreak": {"tracks": drawn["tiebreak"]},
    }


def _even_sets(tracks: list[Json], count: int, rng: random.Random) -> list[list[Json]]:
    """Deal the songs like cards, hardest first, so that no team gets a harder set."""
    ranked = sorted(tracks, key=lambda t: -t["difficulty"])
    sets = [ranked[i::count] for i in range(count)]
    for songs in sets:
        rng.shuffle(songs)
    rng.shuffle(sets)
    return sets


def guess_songs(songs: list[Json]) -> list[Json]:
    """Songs a themed match can use. The console counts these."""
    return [s for s in songs if cues_for_round(s, "guess")]


def _simple_attempt(
    songs: list[Json], genres: list[str], history: list[Json], rng: random.Random, themed: bool
) -> Json:
    """Only songs to recognise: evenly spread over the genres, or all those of the chosen themes."""
    draft = _Draft(songs, [], history, rng)
    # First, because fewer songs suit it.
    tiebreak = draft.draw("tiebreak", TIEBREAK_COUNT)
    if themed:
        guess = draft.draw("guess", min(GUESS_COUNT, len(songs) - TIEBREAK_COUNT))
    else:
        guess = [t for g in genres for t in draft.draw("guess", GUESS_PER_GENRE, genre=g)]
    rng.shuffle(guess)
    return {"guess": {"tracks": guess}, "tiebreak": {"tracks": tiebreak}}


def build_rounds(
    archive: Json,
    entries: list[Json],
    seed: int,
    mode: str = "full",
    themes: list[str] | None = None,
    teams: int = DEFAULT_TEAMS,
) -> tuple[Json, bool]:
    """Fill all rounds, or raise explaining what is missing.

    `themes` filter the songs. A full match then gets shorter, with at least one set of the 7x30 per team.

    Return (rounds, history_ignored).
    """
    songs = [s for s in archive["songs"] if s.get("active", True)]
    genres = list(archive["genres"])
    if mode == "simple":
        if themes:
            songs = filter_songs(guess_songs(songs), archive.get("themes", {}), themes)
            if len(songs) < MIN_THEMED_SONGS:
                raise SarabandaError(
                    f"Con questi temi i brani sono {len(songs)}, ne servono almeno {MIN_THEMED_SONGS}"
                )
        # Songs heard before come back only when the others run out.
        rng = random.Random(f"{seed}-simple")
        return _simple_attempt(songs, genres, entries, rng, bool(themes)), False
    if themes:
        songs = filter_songs(songs, archive.get("themes", {}), themes)
    pairs = chart_pairs(songs)
    years = len({a["chart"]["year"] for a, _ in pairs})
    if themes:
        options = [
            Sizes(*rounds, sets) for rounds in THEMED_ROUNDS for sets in range(RUSH_SETS, teams - 1, -1)
        ]
        shortage = _shortage(songs, years, options[-1])
        if shortage:
            raise SarabandaError(f"Con questi temi e {teams} squadre non basta. {shortage}")
        options = [sizes for sizes in options if not _shortage(songs, years, sizes)]
    else:
        options = [
            Sizes(len(genres) * WARMUP_PER_GENRE, BLIND_COUNT, count, AUCTION_COUNT, RUSH_SETS)
            for count in HIT_PARADE_COUNTS
        ]
        # Not worth trying: too few years or too few songs. The last one explains what is missing.
        options = [s for s in options[:-1] if s.hit_parade <= years and s.songs <= len(songs)] + options[-1:]

    error: SarabandaError | None = None
    # Second pass without history: a repeated song beats no match at all.
    for history in ([entries, []] if entries else [[]]):
        for sizes in options:
            label = "-".join(map(str, sizes)) if themes else sizes.hit_parade
            for attempt in range(THEMED_ATTEMPTS if themes else ATTEMPTS):
                rng = random.Random(f"{seed}-{len(history)}-{label}-{attempt}")
                try:
                    rounds = _attempt(
                        songs, genres, pairs, archive["chart_source"], history, sizes, rng, bool(themes)
                    )
                    return rounds, bool(entries) and not history
                except SarabandaError as exc:
                    error = exc
    raise SarabandaError(f"Partita non generabile con questo archivio. {error}")


def _shortage(songs: list[Json], chart_years: int, sizes: Sizes) -> str:
    """What these songs lack for a match of this size, empty when they should be enough."""
    checks = (
        ("Brani", len(songs), sizes.songs),
        ("Riconoscibili dall'inizio, per Asta e 7x30", sum(bool(s.get("fast_intro")) for s in songs), sizes.fast),
        ("Cantati, per la Strofa cieca", sum(bool(cues_for_round(s, BLIND_ROUND)) for s in songs), sizes.blind),
        ("Anni con due brani in classifica, per Hit Parade", chart_years, sizes.hit_parade),
    )
    return next((f"{what}: {have}, ne servono almeno {need}." for what, have, need in checks if have < need), "")


def iter_tracks(rounds: Json) -> list[Json]:
    """All tracks of a match, in playing order."""
    tracks: list[Json] = []
    for content in rounds.values():
        tracks += content.get("tracks", [])
        tracks += [c[k] for c in content.get("challenges", []) for k in ("song_a", "song_b")]
        tracks += [t for songs in content.get("sets", []) for t in songs]
    return tracks


def updated_history(entries: list[Json], rounds: Json, match_id: str) -> list[Json]:
    """Append this match. Older entries stay, so replacing a match loses nothing else."""
    new = [{"key": f"{t['song_id']}#{t['cue_id']}", "match": match_id} for t in iter_tracks(rounds)]
    return [e for e in entries if e["match"] != match_id] + new


def load_history(path: Path) -> list[Json]:
    if not path.exists():
        return []
    entries = load_json(path).get("used")
    if not isinstance(entries, list) or not all(
        isinstance(e, dict) and isinstance(e.get("key"), str) and isinstance(e.get("match"), str)
        for e in entries
    ):
        raise SarabandaError(f"Storico non valido: {path}. Correggilo o usa --reset-history.")
    return entries


def reset_history(path: Path, confirmed: bool) -> bool:
    """Empty the history after confirmation. Return False when cancelled."""
    if not confirmed:
        try:
            answer = input("Azzerare lo storico dei brani già usati? [s/N] ")
        except EOFError:
            answer = ""
        if answer.strip().lower() not in ("s", "si", "sì"):
            return False
    save_json(path, {"schema_version": SCHEMA_VERSION, "used": []})
    return True


def _clock(seconds: float) -> str:
    tenths = round(seconds * 10)
    return f"{tenths // 600:02d}:{tenths % 600 / 10:04.1f}"


def _row(track: Json) -> str:
    cue = next(c for c in track["cues"] if c["id"] == track["cue_id"])
    times = _clock(cue["start_at"])
    if cue.get("pause_at") is not None:
        times += f" - {_clock(cue['pause_at'])}"
    return f"{track['title']} | {track['artist']} | {track['year']} | {times}"


def render_backup(match: Json) -> str:
    """Printable plan B with every answer."""
    head = "| # | Titolo | Artista | Anno | Tempi |\n| :-: | :--- | :--- | :-: | :--- |"
    rounds = match["rounds"]
    out = [f"# Sarabanda: piano B ({match['id']})", "", "**Solo per il DJ: contiene le risposte.**"]

    def table(round_id: str) -> None:
        out.extend(["", f"## {ROUND_TITLES[round_id]}", "", head])
        out.extend(f"| {i} | {_row(t)} |" for i, t in enumerate(rounds[round_id]["tracks"], 1))

    if match["mode"] == "simple":
        table("guess")
        table("tiebreak")
        return "\n".join(out) + "\n"

    table("warmup")
    table("blind_verse")
    out.append("")
    for i, track in enumerate(rounds["blind_verse"]["tracks"], 1):
        cue = next(c for c in track["cues"] if c["id"] == track["cue_id"])
        verse = cue["blind_verse"]
        if not verse:
            out.append(f"{i}. Ferma dove vuoi.")
            continue
        out.append(f"{i}. Ferma dopo: *{verse['stop_after']}* Da cantare: **{verse['next_lyric']}**")

    out.extend(["", f"## {ROUND_TITLES['hit_parade']}", ""])
    out.append("| # | Lato A | Lato B | Vincitore | Anno | Classifica |")
    out.append("| :-: | :--- | :--- | :-: | :-: | :--- |")
    for i, c in enumerate(rounds["hit_parade"]["challenges"], 1):
        a, b = (f"{c[k]['title']} ({c[k]['artist']}), n. {c[k]['peak']}" for k in ("song_a", "song_b"))
        out.append(f"| {i} | {a} | {b} | {c['winner'].upper()} | {c['year']} | {c['chart']} |")

    table("auction")
    out.extend(["", f"## {ROUND_TITLES['7x30']}"])
    for number, songs in enumerate(rounds["7x30"]["sets"], 1):
        out.extend(["", f"### Squadra {number}", "", head])
        out.extend(f"| {i} | {_row(t)} |" for i, t in enumerate(songs, 1))

    table("tiebreak")
    return "\n".join(out) + "\n"


def _parse_date(value: str) -> str:
    """A date, with the number that tells apart the matches of one day (20261231_2)."""
    day, separator, number = value.partition("_")
    try:
        parsed = datetime.strptime(day, "%Y%m%d").strftime("%Y%m%d")
        if separator and (not number.isdecimal() or int(number) < 2):
            raise ValueError(value)
    except ValueError:
        raise argparse.ArgumentTypeError("usa il formato AAAAMMGG, es. 20261231 o 20261231_2") from None
    return f"{parsed}_{int(number)}" if separator else parsed


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Genera una partita di Sarabanda.")
    parser.add_argument("--date", type=_parse_date, default=date.today().strftime("%Y%m%d"),
                        help="data nel nome del file, AAAAMMGG o AAAAMMGG_2 (default: oggi)")
    parser.add_argument("--mode", choices=MODES, default="full",
                        help="full: tutte le manche (default); simple: solo Indovina la Canzone")
    parser.add_argument("--themes", default="", help="temi di songs.json separati da virgola, es. anni_80,rock")
    parser.add_argument("--teams", type=int, choices=TEAM_COUNTS, default=DEFAULT_TEAMS,
                        help=f"con full e temi: squadre che giocano il 7x30 (default: {DEFAULT_TEAMS})")
    parser.add_argument("--seed", type=int, help="seme per rigenerare la stessa partita")
    parser.add_argument("--force", action="store_true", help="sovrascrive la partita di quella data")
    parser.add_argument("--dry-run", action="store_true", help="non scrive alcun file")
    parser.add_argument("--reset-history", action="store_true", help="azzera lo storico dei brani usati ed esce, senza generare")
    parser.add_argument("--yes", action="store_true", help="con --reset-history: non chiede conferma")
    return parser.parse_args(argv)


def run(
    args: argparse.Namespace,
    songs_path: Path = SONGS_PATH,
    history_path: Path = HISTORY_PATH,
    matches_dir: Path = MATCHES_DIR,
) -> Json:
    match_id = f"match_{args.date}"
    match_path = matches_dir / f"{match_id}.json"
    if match_path.exists() and not (args.force or args.dry_run):
        raise SarabandaError(f"{match_path.name} esiste già. Usa --force per sostituirla o --date.")

    archive = load_json(songs_path)
    errors = data_errors(archive)
    if errors:
        raise SarabandaError("Archivio da correggere:\n  - " + "\n  - ".join(errors))
    entries = load_history(history_path)
    if args.force:
        # A replaced match was not played: free its songs.
        entries = [e for e in entries if e["match"] != match_id]

    seed = args.seed if args.seed is not None else random.SystemRandom().randrange(10**6)
    themes = [theme_id for theme_id in args.themes.split(",") if theme_id]
    rounds, history_ignored = build_rounds(archive, entries, seed, args.mode, themes, args.teams)
    if history_ignored:
        print("ATTENZIONE: brani insufficienti, storico ignorato per questa partita.", file=sys.stderr)
    match = {
        "schema_version": MATCH_SCHEMA_VERSION,
        "id": match_id,
        "mode": args.mode,
        "themes": [archive["themes"][theme_id]["label"] for theme_id in themes],
        "seed": seed,
        "genres": archive["genres"],
        "rounds": rounds,
    }
    if args.dry_run:
        return match

    urls = [t["sources"]["spotify_url"] for t in iter_tracks(rounds) if t["sources"]["spotify_url"]]
    urls_path = matches_dir / f"{match_id}_urls.txt"
    backup = render_backup(match)  # Before any write, so a failure leaves no partial match.
    save_json(match_path, match)
    write_text(matches_dir / f"{match_id}_backup.md", backup)
    if urls:
        write_text(urls_path, "\n".join(urls) + "\n")
    else:
        urls_path.unlink(missing_ok=True)  # Stale export of a replaced match.
    save_json(
        history_path,
        {"schema_version": SCHEMA_VERSION, "used": updated_history(entries, rounds, match_id)},
    )
    return match


def create_next_match(
    mode: str = "full",
    songs_path: Path = SONGS_PATH,
    history_path: Path = HISTORY_PATH,
    matches_dir: Path = MATCHES_DIR,
    themes: str = "",
    teams: int = DEFAULT_TEAMS,
    seed: int | None = None,
) -> Json:
    """New match for today under a free name: an existing match is never replaced."""
    args = parse_args(["--mode", mode, f"--themes={themes}", f"--teams={teams}"])
    args.seed = seed
    today, number = args.date, 1
    while (matches_dir / f"match_{args.date}.json").exists():
        number += 1
        args.date = f"{today}_{number}"
    return run(args, songs_path, history_path, matches_dir)


def preview_match(
    themes: str, teams: int, songs_path: Path = SONGS_PATH, history_path: Path = HISTORY_PATH
) -> Json:
    """What a full match on these themes would play. The same seed then creates that very match."""
    match = run(parse_args(["--dry-run", f"--themes={themes}", f"--teams={teams}"]), songs_path, history_path)
    rounds = match["rounds"]
    return {
        "seed": match["seed"],
        "songs": len(iter_tracks(rounds)),
        "rounds": {round_id: len(next(iter(content.values()))) for round_id, content in rounds.items()},
    }


def print_summary(match: Json, dry_run: bool) -> None:
    rounds = match["rounds"]
    tracks = iter_tracks(rounds)
    print(f"{match['id']} (seme {match['seed']}): {len(tracks)} brani")
    if "hit_parade" in rounds:
        print(f"  Hit Parade: {len(rounds['hit_parade']['challenges'])} coppie")

    rough = [
        t["song_id"] for t in rounds.get("blind_verse", {}).get("tracks", [])
        for c in t["cues"] if c["id"] == t["cue_id"] and c.get("blind_verse") and not c.get("calibrated")
    ]
    if rough:
        print(f"  Strofa cieca, tagli suggeriti non calibrati: {', '.join(rough)}")
    linked = sum(bool(t["sources"]["spotify_url"]) for t in tracks)
    if linked < len(tracks):
        print(f"  Export Spotify: {linked} link su {len(tracks)}")
    print("  Prova: nessun file scritto." if dry_run else "  File scritti in matches/")


def main(argv: list[str] | None = None) -> int:
    setup_console()
    args = parse_args(argv)
    try:
        if args.reset_history:
            done = reset_history(HISTORY_PATH, args.yes)
            print("Storico azzerato." if done else "Annullato: storico invariato.")
            return 0
        match = run(args)
    except SarabandaError as exc:
        print(f"Errore: {exc}", file=sys.stderr)
        return 1
    print_summary(match, args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
