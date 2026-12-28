"""Generate a complete match: JSON for the DJ console, printable backup, Spotify URLs."""

from __future__ import annotations

import argparse
import random
import sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path

from common import (
    HISTORY_PATH,
    HIT_PARADE_PATH,
    MATCHES_DIR,
    SCHEMA_VERSION,
    SONGS_PATH,
    Json,
    SarabandaError,
    cues_for_round,
    load_json,
    pair_is_verified,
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
POOL_PER_GENRE = 2
POOL_MAX_PER_GENRE = 3
SPRINT_COUNT = 10
TIEBREAK_COUNT = 3

ATTEMPTS = 100

ROUND_TITLES = {
    "warmup": "1. Riscaldamento",
    "blind_verse": "2. Strofa cieca",
    "hit_parade": "3. Hit Parade",
    "cross_genre": "4. Generi incrociati",
    "7x30": "5. Il 7x30",
    "tiebreak": "Spareggio",
}


class _Draft:
    """One random attempt at filling every round without repeating a song."""

    def __init__(
        self, songs: list[Json], pairs: list[Json], history: list[Json], rng: random.Random
    ) -> None:
        self.songs = {s["id"]: s for s in songs}
        self.available = dict(self.songs)
        self.rng = rng
        # Recency is counted in matches, so songs of the same match tie and get shuffled.
        order = {m: i for i, m in enumerate(dict.fromkeys(e["match"] for e in history))}
        self.cue_last = {e["key"]: order[e["match"]] for e in history}
        self.song_last = {e["key"].split("#")[0]: order[e["match"]] for e in history}
        self.pair_songs = {p[k]["song_id"] for p in pairs for k in ("song_a", "song_b")}
        self.blind_songs = {s["id"] for s in songs if cues_for_round(s, "blind_verse")}

    def is_scarce(self, song_id: str, round_id: str) -> bool:
        """Songs better kept for the few rounds that depend on them."""
        if song_id in self.pair_songs:
            return round_id != "hit_parade"
        return song_id in self.blind_songs and round_id != "blind_verse"

    def _best_cue(self, song: Json, round_id: str) -> tuple[tuple, Json] | None:
        """Rank: unheard song, then unheard cue, then least recently used cue.

        Blind verses need exact timing, so there calibrated cues always win.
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
            rank = (uncalibrated, freshness[0], scarce, freshness[1], self.rng.random())
            ranked.append((rank, cue))
        return min(ranked, key=lambda r: r[0]) if ranked else None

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
        reserve_per_genre: int = 0,
        fast_only: bool = False,
        skip_scarce: bool = False,
    ) -> list[Json]:
        """Draw songs, keeping at least `reserve_per_genre` songs in each genre."""
        candidates = []
        for song in self.available.values():
            if genre and song["genre"] != genre:
                continue
            if fast_only and not song.get("fast_intro"):
                continue
            if skip_scarce and self.is_scarce(song["id"], round_id):
                continue
            best = self._best_cue(song, round_id)
            if best:
                candidates.append((best[0], song, best[1]))
        candidates.sort(key=lambda c: c[0])

        tracks: list[Json] = []
        counts = self._genre_counts()
        for _, song, cue in candidates:
            if len(tracks) == count:
                break
            if counts[song["genre"]] <= reserve_per_genre:
                continue
            counts[song["genre"]] -= 1
            tracks.append(self.take(song["id"], round_id, cue))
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


def _winner(pair: Json) -> str | None:
    if not pair_is_verified(pair):
        return None
    return "a" if pair["song_a"]["peak"] < pair["song_b"]["peak"] else "b"


def _draw_hit_parade(
    draft: _Draft, pairs: list[Json], count: int, reserve: int
) -> list[Json]:
    def heard(pair: Json) -> tuple[int, float]:
        last = max(draft.song_last.get(pair[k]["song_id"], -1) for k in ("song_a", "song_b"))
        return (last, draft.rng.random())

    challenges: list[Json] = []
    for pair in sorted(pairs, key=heard):
        if len(challenges) == count:
            break
        ids = [pair["song_a"]["song_id"], pair["song_b"]["song_id"]]
        if any(i not in draft.available for i in ids):
            continue
        after = draft._genre_counts()
        after.subtract(draft.available[i]["genre"] for i in ids)
        if any(after[draft.available[i]["genre"]] < reserve for i in ids):
            continue
        challenges.append(
            {
                "pair_id": pair["id"],
                "year": pair["year"],
                "chart": pair["chart"],
                "winner": _winner(pair),
                "song_a": {**draft.take(ids[0], "hit_parade"), "peak": pair["song_a"].get("peak")},
                "song_b": {**draft.take(ids[1], "hit_parade"), "peak": pair["song_b"].get("peak")},
            }
        )
    if len(challenges) < count:
        raise SarabandaError(
            f"{ROUND_TITLES['hit_parade']}: servono {count} coppie, "
            f"utilizzabili {len(challenges)}"
        )
    return challenges


def _attempt(
    songs: list[Json],
    genres: list[str],
    pairs: list[Json],
    history: list[Json],
    hit_parade_count: int,
    rng: random.Random,
) -> Json:
    draft = _Draft(songs, pairs, history, rng)
    reserve = POOL_PER_GENRE + WARMUP_PER_GENRE

    # Tightest constraints first: see PROJECT.md, task 1.3.
    hit_parade = _draw_hit_parade(draft, pairs, hit_parade_count, reserve)
    blind = draft.draw("blind_verse", BLIND_COUNT, reserve_per_genre=reserve)
    pools = {g: draft.draw("cross_genre", POOL_PER_GENRE, genre=g) for g in genres}
    warmup = [t for g in genres for t in draft.draw("warmup", WARMUP_PER_GENRE, genre=g)]
    sprint = draft.draw("7x30", SPRINT_COUNT, fast_only=True)
    tiebreak = draft.draw("tiebreak", TIEBREAK_COUNT)

    for genre, pool in pools.items():
        while len(pool) < POOL_MAX_PER_GENRE:
            try:
                pool += draft.draw("cross_genre", 1, genre=genre, skip_scarce=True)
            except SarabandaError:
                break  # The extra song is optional.

    rng.shuffle(warmup)
    rng.shuffle(sprint)
    return {
        "warmup": {"tracks": warmup},
        "blind_verse": {"tracks": blind},
        "hit_parade": {"challenges": hit_parade},
        "cross_genre": {"pools": pools},
        "7x30": {"tracks": sprint},
        "tiebreak": {"tracks": tiebreak},
    }


def build_rounds(
    archive: Json,
    hit_parade: Json,
    entries: list[Json],
    seed: int,
    allow_unverified: bool = False,
) -> tuple[Json, bool]:
    """Fill all rounds, or raise explaining what is missing.

    Return (rounds, history_ignored).
    """
    songs = [s for s in archive["songs"] if s.get("active", True)]
    active_ids = {s["id"] for s in songs}
    genres = list(archive["genres"])
    minimum = min(HIT_PARADE_COUNTS)

    pairs = [
        p for p in hit_parade["pairs"]
        if {p["song_a"]["song_id"], p["song_b"]["song_id"]} <= active_ids
    ]
    if not allow_unverified:
        verified = [p for p in pairs if pair_is_verified(p)]
        if len(verified) < minimum <= len(pairs):
            raise SarabandaError(
                f"Hit Parade: {len(verified)} coppie con classifica verificata, ne servono "
                f"{minimum}. Compila i campi 'peak' in data/hit_parade.json, oppure usa "
                "--allow-unverified."
            )
        pairs = verified

    error: SarabandaError | None = None
    # Second pass without history: a repeated song beats no match at all.
    for history in ([entries, []] if entries else [[]]):
        for count in HIT_PARADE_COUNTS:
            if count > max(len(pairs), minimum):
                continue
            for attempt in range(ATTEMPTS):
                rng = random.Random(f"{seed}-{len(history)}-{count}-{attempt}")
                try:
                    rounds = _attempt(songs, genres, pairs, history, count, rng)
                    return rounds, bool(entries) and not history
                except SarabandaError as exc:
                    error = exc
    raise SarabandaError(f"Partita non generabile con questo archivio. {error}")


def iter_tracks(rounds: Json) -> list[Json]:
    """All tracks of a match, in playing order."""
    return [
        *rounds["warmup"]["tracks"],
        *rounds["blind_verse"]["tracks"],
        *(c[k] for c in rounds["hit_parade"]["challenges"] for k in ("song_a", "song_b")),
        *(t for pool in rounds["cross_genre"]["pools"].values() for t in pool),
        *rounds["7x30"]["tracks"],
        *rounds["tiebreak"]["tracks"],
    ]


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

    table("warmup")
    table("blind_verse")
    out.append("")
    for i, track in enumerate(rounds["blind_verse"]["tracks"], 1):
        cue = next(c for c in track["cues"] if c["id"] == track["cue_id"])
        verse = cue["blind_verse"]
        out.append(f"{i}. Ferma dopo: *{verse['stop_after']}* Da cantare: **{verse['next_lyric']}**")

    out.extend(["", f"## {ROUND_TITLES['hit_parade']}", ""])
    out.append("| # | Brano A | Brano B | Vincitore | Anno | Classifica |")
    out.append("| :-: | :--- | :--- | :-: | :-: | :--- |")
    for i, c in enumerate(rounds["hit_parade"]["challenges"], 1):
        a, b = (f"{c[k]['title']} ({c[k]['artist']}), n. {c[k]['peak'] or '?'}" for k in ("song_a", "song_b"))
        winner = (c["winner"] or "da verificare").upper()
        out.append(f"| {i} | {a} | {b} | {winner} | {c['year']} | {c['chart']} |")

    out.extend(["", f"## {ROUND_TITLES['cross_genre']}"])
    for genre, pool in rounds["cross_genre"]["pools"].items():
        out.extend(["", f"### {match['genres'][genre]['label']}", "", head])
        out.extend(f"| {i} | {_row(t)} |" for i, t in enumerate(pool, 1))

    table("7x30")
    table("tiebreak")
    return "\n".join(out) + "\n"


def _parse_date(value: str) -> str:
    try:
        return datetime.strptime(value, "%Y%m%d").strftime("%Y%m%d")
    except ValueError:
        raise argparse.ArgumentTypeError("usa il formato AAAAMMGG, es. 20261231") from None


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Genera una partita di Sarabanda.")
    parser.add_argument("--date", type=_parse_date, default=date.today().strftime("%Y%m%d"),
                        help="data nel nome del file, AAAAMMGG (default: oggi)")
    parser.add_argument("--seed", type=int, help="seme per rigenerare la stessa partita")
    parser.add_argument("--force", action="store_true", help="sovrascrive la partita di quella data")
    parser.add_argument("--dry-run", action="store_true", help="non scrive alcun file")
    parser.add_argument("--reset-history", action="store_true", help="azzera lo storico dei brani usati ed esce, senza generare")
    parser.add_argument("--yes", action="store_true", help="con --reset-history: non chiede conferma")
    parser.add_argument("--allow-unverified", action="store_true",
                        help="accetta coppie Hit Parade senza classifica verificata")
    return parser.parse_args(argv)


def run(
    args: argparse.Namespace,
    songs_path: Path = SONGS_PATH,
    hit_parade_path: Path = HIT_PARADE_PATH,
    history_path: Path = HISTORY_PATH,
    matches_dir: Path = MATCHES_DIR,
) -> Json:
    match_id = f"match_{args.date}"
    match_path = matches_dir / f"{match_id}.json"
    if match_path.exists() and not (args.force or args.dry_run):
        raise SarabandaError(f"{match_path.name} esiste già. Usa --force per sostituirla o --date.")

    archive, hit_parade = load_json(songs_path), load_json(hit_parade_path)
    errors = data_errors(archive, hit_parade)
    if errors:
        raise SarabandaError("Archivio da correggere:\n  - " + "\n  - ".join(errors))
    entries = load_history(history_path)
    if args.force:
        # A replaced match was not played: free its songs.
        entries = [e for e in entries if e["match"] != match_id]

    seed = args.seed if args.seed is not None else random.SystemRandom().randrange(10**6)
    rounds, history_ignored = build_rounds(
        archive, hit_parade, entries, seed, args.allow_unverified
    )
    if history_ignored:
        print("ATTENZIONE: brani insufficienti, storico ignorato per questa partita.", file=sys.stderr)
    match = {
        "schema_version": SCHEMA_VERSION,
        "id": match_id,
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


def print_summary(match: Json, dry_run: bool) -> None:
    rounds = match["rounds"]
    tracks = iter_tracks(rounds)
    print(f"{match['id']} (seme {match['seed']}): {len(tracks)} brani")
    print(f"  Hit Parade: {len(rounds['hit_parade']['challenges'])} coppie")

    unverified = [c["pair_id"] for c in rounds["hit_parade"]["challenges"] if c["winner"] is None]
    if unverified:
        print(f"  ATTENZIONE: senza classifica verificata: {', '.join(unverified)}")
    rough = [
        t["song_id"] for t in rounds["blind_verse"]["tracks"]
        if not next(c for c in t["cues"] if c["id"] == t["cue_id"]).get("calibrated")
    ]
    if rough:
        print(f"  ATTENZIONE: Strofa cieca da calibrare: {', '.join(rough)}")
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
