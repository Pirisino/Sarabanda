"""Tests for the preparation scripts. Run: python -m unittest discover -s tests"""

from __future__ import annotations

import copy
import http.client
import json
import sys
import tempfile
import threading
import unittest
from collections import Counter
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import apply_cues  # noqa: E402
import generate_match as gm  # noqa: E402
import measure_silence  # noqa: E402
import serve  # noqa: E402
from common import (  # noqa: E402
    SONGS_PATH,
    SarabandaError,
    cues_for_round,
    filter_songs,
    load_json,
    save_json,
)
from validate_data import data_errors, validate  # noqa: E402

def build(*args, **kwargs) -> dict:
    """Rounds only, asserting that the history was honoured."""
    rounds, history_ignored = gm.build_rounds(*args, **kwargs)
    assert not history_ignored
    return rounds


GENRES = [f"g{i}" for i in range(10)]


def make_cue(cue_id: str, rounds: list[str], **extra) -> dict:
    return {"id": cue_id, "label": cue_id, "rounds": rounds, "difficulty": 1, "start_at": 0.0,
            "pause_at": None, "blind_verse": None, "note": "", **extra}


def make_blind(cue_id: str, **extra) -> dict:
    return make_cue(cue_id, ["blind_verse"], start_at=10.0, pause_at=20.0,
                    blind_verse={"stop_after": "a", "next_lyric": "b"}, **extra)


def make_archive(per_genre: int = 12, blind_per_genre: int = 2, chart_years: int = 6) -> dict:
    """Songs 10 and 11 of the first `chart_years` genres are 1st and 5th in the same chart."""
    songs = []
    for g, genre in enumerate(GENRES):
        for n in range(per_genre):
            cues = [make_cue("intro", ["any"])]
            if n < blind_per_genre:
                cues += [make_blind("b1"), make_blind("b2")]
            songs.append({
                "id": f"{genre}_{n}", "title": f"T{n}", "artist": "A", "genre": genre,
                "year": 2000, "difficulty": 1,
                "chart": {"year": 1990 + g, "position": 1 if n == 10 else 5}
                if n in (10, 11) and g < chart_years else None, "fast_intro": True, "active": True, "cues": cues,
                "sources": {"local_file": "x.mp3", "spotify_url": "https://open.spotify.com/track/PLACEHOLDER"},
            })
    return {"schema_version": "1.1", "chart_source": "FIMI", "genres": {g: {"label": g, "color": "#fff"} for g in GENRES},
            "songs": songs}


def chart_of(archive: dict, song_id: str) -> dict:
    return next(s for s in archive["songs"] if s["id"] == song_id)["chart"]


class MatchAssertions(unittest.TestCase):
    def assert_valid_match(self, rounds: dict, genres: list[str], songs: list[dict] = ()) -> None:
        tags = {s["id"]: s.get("tags", []) for s in songs}
        charts = {s["id"]: s["chart"] for s in songs}
        if songs:
            for c in rounds["hit_parade"]["challenges"]:
                for side in ("song_a", "song_b"):
                    self.assertEqual(charts[c[side]["song_id"]], {"year": c["year"], "position": c[side]["peak"]})
        ids = [t["song_id"] for t in gm.iter_tracks(rounds)]
        self.assertEqual(len(ids), len(set(ids)), "duplicated song")
        self.assertEqual(Counter(t["genre"] for t in rounds["warmup"]["tracks"]),
                         Counter({g: 1 for g in genres}))
        self.assertEqual(len(rounds["blind_verse"]["tracks"]), 6)
        self.assertIn(len(rounds["hit_parade"]["challenges"]), (4, 5))
        self.assertEqual(len(rounds["auction"]["tracks"]), 6)
        self.assertEqual([len(songs) for songs in rounds["7x30"]["sets"]], [7] * 6)
        self.assertEqual(len(rounds["tiebreak"]["tracks"]), 3)
        for track in gm.iter_tracks(rounds):
            self.assertIn(track["cue_id"], [c["id"] for c in track["cues"]])
        for track in rounds["blind_verse"]["tracks"]:
            self.assertNotIn("strumentale", tags.get(track["song_id"], []))


class RealArchiveTest(MatchAssertions):
    @classmethod
    def setUpClass(cls) -> None:
        cls.archive = load_json(SONGS_PATH)

    def test_200_seeds(self) -> None:
        for seed in range(200):
            with self.subTest(seed=seed):
                rounds = build(self.archive, [], seed)
                self.assert_valid_match(rounds, list(self.archive["genres"]), self.archive["songs"])

    def test_second_match_has_other_blind_verses(self) -> None:
        first = build(self.archive, [], 1)
        used = gm.updated_history([], first, "m1")
        second = build(self.archive, used, 2)
        self.assert_valid_match(second, list(self.archive["genres"]), self.archive["songs"])
        heard = {t["song_id"] for t in gm.iter_tracks(first)}
        self.assertFalse(heard & {t["song_id"] for t in second["blind_verse"]["tracks"]})

    def test_seed_still_matters_with_full_history(self) -> None:
        first = build(self.archive, [], 1)
        used = gm.updated_history([], first, "m1")
        finals = {
            frozenset(t["song_id"] for t in
                      build(self.archive, used, s)["tiebreak"]["tracks"])
            for s in range(10)
        }
        self.assertGreater(len(finals), 1)

    def test_archive_has_no_errors(self) -> None:
        errors, _ = validate(self.archive, ROOT / "data")
        self.assertEqual(errors, [])


class GeneratorTest(MatchAssertions):
    def test_large_archive_uses_extra_songs(self) -> None:
        rounds = build(make_archive(), [], 1)
        self.assert_valid_match(rounds, GENRES)
        self.assertEqual(len(rounds["hit_parade"]["challenges"]), 5)

    def test_same_seed_same_match(self) -> None:
        a, b, c = (build(make_archive(), [], s) for s in (7, 7, 8))
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_unheard_songs_come_first(self) -> None:
        archive = make_archive(per_genre=20, chart_years=10)
        first = build(archive, [], 1)
        used = gm.updated_history([], first, "m1")
        second = build(archive, used, 2)
        heard = {t["song_id"] for t in gm.iter_tracks(first)}
        self.assertFalse(heard & {t["song_id"] for t in second["blind_verse"]["tracks"]})
        self.assertFalse(heard & {c[k]["song_id"] for c in second["hit_parade"]["challenges"]
                                  for k in ("song_a", "song_b")})

    def test_scarce_songs_are_kept_for_their_rounds(self) -> None:
        archive = make_archive(per_genre=14, chart_years=10)
        scarce = {s["id"] for s in archive["songs"] if s["chart"]}
        for seed in range(30):
            rounds = build(archive, [], seed)
            others = [
                *rounds["warmup"]["tracks"], *rounds["auction"]["tracks"], *rounds["tiebreak"]["tracks"],
                *(t for songs in rounds["7x30"]["sets"] for t in songs),
            ]
            self.assertFalse(scarce & {t["song_id"] for t in others})

    def test_calibrated_blind_cue_preferred(self) -> None:
        archive = make_archive()
        for song in archive["songs"]:
            for cue in song["cues"]:
                cue["calibrated"] = cue["id"] == "b2"
        drawn = [t for seed in range(20) for t in build(archive, [], seed)["blind_verse"]["tracks"]]
        cut = {t["cue_id"] for t in drawn if t["song_id"].endswith(("_0", "_1"))}
        self.assertEqual(cut, {"b2"})

    def test_blind_verse_takes_any_sung_song(self) -> None:
        archive = make_archive(blind_per_genre=1)
        for song in archive["songs"]:
            song["tags"] = ["strumentale"] if song["genre"] in ("g0", "g1") else []
        drawn = [t for seed in range(20) for t in build(archive, [], seed)["blind_verse"]["tracks"]]
        self.assertFalse({t["genre"] for t in drawn} & {"g0", "g1"})
        self.assertEqual({t["cue_id"] for t in drawn if t["song_id"].endswith("_0")}, {"b1"} | {"b2"})
        self.assertGreater(len({t["song_id"] for t in drawn if not t["song_id"].endswith("_0")}), 30)

    def test_backup_without_a_saved_cut(self) -> None:
        archive = make_archive(blind_per_genre=0)
        match = {"id": "m", "mode": "full", "genres": archive["genres"], "rounds": build(archive, [], 1)}
        self.assertEqual(gm.render_backup(match).count("Ferma dove vuoi"), 6)

    def test_missing_songs_are_reported(self) -> None:
        instrumental = make_archive()
        for song in instrumental["songs"]:
            song["tags"] = ["strumentale"]
        with self.assertRaisesRegex(SarabandaError, "Strofa cieca.*servono 6.*disponibili 0"):
            build(instrumental, [], 1)
        archive = make_archive()
        archive["songs"] = [s for s in archive["songs"] if s["genre"] != "g9"]
        with self.assertRaisesRegex(SarabandaError, "genere g9"):
            build(archive, [], 1)

    def test_hit_parade_comes_from_the_charts(self) -> None:
        archive = make_archive()
        winners = set()
        for seed in range(20):
            challenges = build(archive, [], seed)["hit_parade"]["challenges"]
            self.assertEqual(len({c["year"] for c in challenges}), len(challenges))
            for c in challenges:
                for side in ("song_a", "song_b"):
                    self.assertEqual(chart_of(archive, c[side]["song_id"]),
                                     {"year": c["year"], "position": c[side]["peak"]})
                self.assertEqual(c["winner"] == "a", c["song_a"]["peak"] < c["song_b"]["peak"])
                self.assertEqual(c["chart"], "FIMI")
                winners.add(c["winner"])
        self.assertEqual(winners, {"a", "b"}, "the winner must not always be on the same side")

    def test_hit_parade_refuses_songs_without_a_chart(self) -> None:
        archive = make_archive(chart_years=8)
        # Same year of release as many others: only the chart must count.
        for song in archive["songs"]:
            if song["id"] in ("g0_10", "g1_11"):
                song["chart"] = None
            if song["id"] in ("g2_10", "g3_11"):
                del song["chart"]
        ranked = {s["id"] for s in archive["songs"] if s.get("chart")}
        for seed in range(30):
            for c in build(archive, [], seed)["hit_parade"]["challenges"]:
                self.assertLessEqual({c["song_a"]["song_id"], c["song_b"]["song_id"]}, ranked)
                self.assertNotIn(c["year"], range(1990, 1994), "a lone ranked song has no opponent")

    def test_incomplete_chart_stops_the_generator(self) -> None:
        for chart in ({"year": 1990}, {"position": 3}, {"year": 1990, "position": None}, {"year": "1990", "position": 3}, 5):
            archive = make_archive()
            archive["songs"][0]["chart"] = chart
            with self.subTest(chart=chart):
                self.assertTrue([e for e in data_errors(archive) if "chart richiede" in e])

    def test_one_challenge_per_year(self) -> None:
        archive = make_archive()
        chart_of(archive, "g5_10")["year"] = chart_of(archive, "g4_10")["year"]
        chart_of(archive, "g5_10")["position"] = 9
        for seed in range(20):
            years = [c["year"] for c in build(archive, [], seed)["hit_parade"]["challenges"]]
            self.assertEqual(len(years), len(set(years)))

    def test_too_few_chart_pairs(self) -> None:
        with self.assertRaisesRegex(SarabandaError, "servono 4 coppie.*utilizzabili 3"):
            build(make_archive(chart_years=3), [], 1)

    def test_inactive_and_slow_songs(self) -> None:
        archive = make_archive()
        for song in archive["songs"]:
            song["active"] = not song["id"].endswith("_4")
            song["fast_intro"] = not song["id"].endswith("_5")
        rounds = build(archive, [], 1)
        self.assertFalse([t for t in gm.iter_tracks(rounds) if t["song_id"].endswith("_4")])
        fast = [*rounds["auction"]["tracks"], *(t for songs in rounds["7x30"]["sets"] for t in songs)]
        self.assertFalse([t for t in fast if t["song_id"].endswith("_5")])

    def test_7x30_sets_are_equally_hard(self) -> None:
        archive = make_archive()
        for n, song in enumerate(archive["songs"]):
            song["difficulty"] = 1 + n % 3
        for seed in range(20):
            totals = [sum(t["difficulty"] for t in songs) for songs in build(archive, [], seed)["7x30"]["sets"]]
            self.assertLessEqual(max(totals) - min(totals), 2)

    def test_cue_rules(self) -> None:
        song = {"id": "s", "cues": []}
        self.assertEqual(cues_for_round(song, "7x30")[0]["start_at"], 0.0)
        self.assertEqual(cues_for_round(song, "blind_verse")[0]["id"], "virtual")
        self.assertEqual(cues_for_round({**song, "tags": ["strumentale"]}, "blind_verse"), [])
        song = {"id": "s", "cues": [make_cue("i", ["any"]), make_blind("b")]}
        self.assertEqual([c["id"] for c in cues_for_round(song, "blind_verse")], ["b"])
        self.assertEqual([c["id"] for c in cues_for_round(song, "warmup")], ["i"])
        only_blind = {"id": "s", "cues": [make_blind("b")]}
        self.assertEqual(cues_for_round(only_blind, "warmup"), [])
        self.assertEqual(cues_for_round(only_blind, "hit_parade")[0]["id"], "virtual")
        # Cues made in the console have no lyrics.
        song = {"id": "s", "cues": [make_cue("i", ["any"]), make_cue("mine", ["blind_verse"])]}
        self.assertEqual([c["id"] for c in cues_for_round(song, "blind_verse")], ["mine"])
        self.assertEqual([c["id"] for c in cues_for_round(song, "hit_parade")], ["i"])

    def test_auction_plays_the_song_from_its_warmup_cue(self) -> None:
        song = {"id": "s", "cues": [make_cue("i", ["warmup"]), make_cue("f", ["7x30"]), make_cue("o", ["auction"])]}
        self.assertEqual([c["id"] for c in cues_for_round(song, "auction")], ["i", "o"])
        self.assertEqual([c["id"] for c in cues_for_round(song, "guess")], ["i"])

    def test_initial_silence_is_skipped(self) -> None:
        for round_id in ("warmup", "blind_verse", "hit_parade", "auction", "7x30"):
            self.assertEqual(cues_for_round({"id": "s", "cues": [], "lead_silence": 3.1}, round_id)[0]["start_at"], 3.1)
        cues = [make_cue("i", ["any"]), make_cue("late", ["any"], start_at=40.0),
                make_cue("checked", ["any"], start_at=1.0, calibrated=True), make_cue("cut", ["any"], pause_at=2.0)]
        song = {"id": "s", "cues": cues, "lead_silence": 3.1}
        self.assertEqual([c["start_at"] for c in cues_for_round(song, "warmup")], [3.1, 40.0, 1.0, 0.0])
        self.assertEqual(cues[0]["start_at"], 0.0, "the archive must not change")

    def test_history_keeps_older_matches(self) -> None:
        rounds = build(make_archive(), [], 1)
        first = gm.iter_tracks(rounds)[0]
        key = f"{first['song_id']}#{first['cue_id']}"
        entries = gm.updated_history([{"key": key, "match": "old"}], rounds, "new")
        entries = gm.updated_history(entries, rounds, "new")  # Same match replaced.
        self.assertEqual([e["match"] for e in entries if e["key"] == key], ["old", "new"])

    def test_clock(self) -> None:
        self.assertEqual(gm._clock(38.5), "00:38.5")
        self.assertEqual(gm._clock(59.96), "01:00.0")


class ThemesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.archive = make_archive()
        self.archive["themes"] = {
            "old": {"label": "Vecchi", "group": "Epoche", "years": [1960, 1979]},
            "new": {"label": "Nuovi", "group": "Epoche", "years": [2000, 2009]},
            "g1": {"label": "Primo", "group": "Temi", "genres": ["g1"]},
            "loud": {"label": "Forti", "group": "Temi", "tags": ["loud"]},
        }
        for n, song in enumerate(self.archive["songs"]):
            song["year"] = 1970 if n % 2 else 2000
            song["tags"] = ["loud"] if song["genre"] == "g2" else []

    def chosen(self, *themes: str) -> list[dict]:
        return filter_songs(self.archive["songs"], self.archive["themes"], list(themes))

    def test_any_theme_of_a_group_every_group(self) -> None:
        self.assertEqual({s["year"] for s in self.chosen("old")}, {1970})
        self.assertEqual(len(self.chosen("old", "new")), 120)
        self.assertEqual({s["genre"] for s in self.chosen("g1", "loud")}, {"g1", "g2"})
        both = self.chosen("old", "g1", "loud")
        self.assertEqual({(s["year"], s["genre"]) for s in both}, {(1970, "g1"), (1970, "g2")})
        self.assertEqual(len(self.chosen()), 120)
        with self.assertRaisesRegex(SarabandaError, "Temi sconosciuti: nope"):
            self.chosen("nope")

    def test_simple_match_with_themes(self) -> None:
        for seed in range(20):
            rounds = build(self.archive, [], seed, "simple", ["old", "g1", "loud"])
            tracks = gm.iter_tracks(rounds)
            self.assertEqual(len(tracks), 12, "all the songs there are, 3 of them for the tiebreak")
            self.assertEqual(len({t["song_id"] for t in tracks}), 12)
            self.assertEqual({(t["year"], t["genre"]) for t in tracks}, {(1970, "g1"), (1970, "g2")})
        self.assertEqual(len(build(self.archive, [], 1, "simple", ["old"])["guess"]["tracks"]), 30)

    def test_songs_without_a_tiebreak_cue_are_still_played(self) -> None:
        cue = {"id": "c", "rounds": ["warmup", "7x30"], "start_at": 0.0}
        only_guess = {f"g1_{i}" for i in range(3)}
        for song in self.archive["songs"]:
            if song["id"] in only_guess:
                song["cues"] = [cue]
        for seed in range(10):
            rounds = build(self.archive, [], seed, "simple", ["old", "g1", "loud"])
            played = {t["song_id"] for t in rounds["guess"]["tracks"]}
            self.assertEqual(only_guess & played, only_guess & {t["song_id"] for t in gm.iter_tracks(rounds)})
            self.assertEqual(len(gm.iter_tracks(rounds)), 12)
        with mock.patch.object(serve, "load_json", return_value=self.archive):
            self.assertEqual(len(serve.filters()["songs"]), 120)

    def test_themed_match_prefers_unheard_songs(self) -> None:
        first = build(self.archive, [], 1, "simple", ["old"])
        used = gm.updated_history([], first, "m1")
        second = build(self.archive, used, 2, "simple", ["old"])
        heard = {t["song_id"] for t in gm.iter_tracks(first)}
        # 60 songs, 33 each time: the 27 left must all be there.
        self.assertEqual(len(heard & {t["song_id"] for t in gm.iter_tracks(second)}), 6)

    def test_too_few_songs_or_wrong_mode(self) -> None:
        self.archive["songs"] = [s for s in self.archive["songs"] if s["genre"] != "g1" or s["id"] in ("g1_0", "g1_1")]
        with self.assertRaisesRegex(SarabandaError, "i brani sono 2, ne servono almeno 8"):
            build(self.archive, [], 1, "simple", ["g1"])
        with self.assertRaisesRegex(SarabandaError, "e 4 squadre non basta. Brani: 2, ne servono almeno 50"):
            build(self.archive, [], 1, "full", ["g1"])

    def test_full_match_with_themes_fits_the_songs(self) -> None:
        def sizes(rounds: dict) -> list[int]:
            return [len(next(iter(content.values()))) for content in rounds.values()]

        # Both songs of a chart must be of the theme.
        for song in self.archive["songs"]:
            if song["chart"]:
                song["year"] = 1970
        songs = {s["id"]: s for s in self.chosen("old")}
        self.assertEqual(len(songs), 66)
        for teams, expected in ((2, [10, 6, 5, 6, 4, 3]), (4, [10, 6, 5, 6, 4, 3]), (5, [8, 5, 4, 5, 5, 3])):
            for seed in range(10):
                rounds = build(self.archive, [], seed, "full", ["old"], teams)
                ids = [t["song_id"] for t in gm.iter_tracks(rounds)]
                self.assertEqual(sizes(rounds), expected)
                self.assertEqual(len(ids), len(set(ids)))
                self.assertLessEqual(set(ids), set(songs))
                self.assertEqual({len(s) for s in rounds["7x30"]["sets"]}, {7})
        # Six sets and the shortest auction need 46 fast songs; Hit Parade may take 6 more.
        for song in list(songs.values())[:14]:
            song["fast_intro"] = False
        for seed in range(10):
            self.assertEqual(sizes(build(self.archive, [], seed, "full", ["old"], 6)), [5, 4, 3, 4, 6, 3])
        for song in list(songs.values())[:21]:
            song["fast_intro"] = False
        with self.assertRaisesRegex(SarabandaError, "Riconoscibili dall'inizio, per Asta e 7x30: 45"):
            build(self.archive, [], 1, "full", ["old"], 6)

    def test_themes_without_charts_or_lyrics(self) -> None:
        for song in self.archive["songs"]:
            song["chart"] = None
        with self.assertRaisesRegex(SarabandaError, "per Hit Parade: 0, ne servono almeno 3"):
            build(self.archive, [], 1, "full", ["old"])
        for song in self.archive["songs"]:
            song["tags"] = ["strumentale"]
        with self.assertRaisesRegex(SarabandaError, "per la Strofa cieca: 0, ne servono almeno 4"):
            build(self.archive, [], 1, "full", ["old"])

    def test_broken_themes_are_reported(self) -> None:
        self.assertEqual(data_errors(self.archive), [])
        for theme, expected in (
            ({"label": "x"}, "servono label e group"),
            ({"label": "x", "group": "g"}, "almeno uno"),
            ({"label": "x", "group": "g", "years": [1990, 1980]}, "years deve"),
            ({"label": "x", "group": "g", "genres": ["nope"]}, "genere sconosciuto 'nope'"),
            ({"label": "x", "group": "g", "tags": "rock"}, "tags deve"),
        ):
            self.archive["themes"] = {"bad": theme}
            with self.subTest(theme=theme):
                self.assertTrue([e for e in data_errors(self.archive) if expected in e])

    def test_filters_for_the_console(self) -> None:
        self.archive["songs"][0]["active"] = False
        with mock.patch.object(serve, "load_json", return_value=self.archive):
            data = serve.filters()
        self.assertEqual([t["id"] for t in data["themes"]], ["old", "new", "g1", "loud"])
        self.assertEqual(len(data["songs"]), 119)
        self.assertEqual(sum("old" in ids and "g1" in ids for ids in data["songs"]), 6)
        self.assertNotIn("T1", str(data))


class SilenceTest(unittest.TestCase):
    TEXT = """{ "songs": [
    { "id": "a",
      "fast_intro": true,
      "cues": [{ "id": "b" }] },
    { "id": "b",
      "fast_intro": false,
      "cues": [] }
] }
"""

    def test_log(self) -> None:
        log = "x silence_start: 0\nx silence_end: 1.79 | silence_duration: 1.79\nsilence_start: 9\nsilence_end: 10"
        self.assertEqual(measure_silence.silence_from_log(log), 1.7)
        self.assertEqual(measure_silence.silence_from_log("silence_start: 3.2\nsilence_end: 4.1"), 0.0)
        self.assertEqual(measure_silence.silence_from_log("no silence"), 0.0)

    def test_only_one_line_is_added(self) -> None:
        text = measure_silence.with_silences(self.TEXT, {"b": 1.7})
        added = [line for line in text.splitlines() if line not in self.TEXT.splitlines()]
        self.assertEqual(added, ['      "lead_silence": 1.7,'])
        self.assertEqual(text.replace(added[0] + "\n", ""), self.TEXT)

    def test_unexpected_layout_is_refused(self) -> None:
        with self.assertRaisesRegex(SarabandaError, "formato inatteso"):
            measure_silence.with_silences('{"songs": [{"id": "a"}]}', {"a": 1.0})


class FilesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.archive = make_archive()
        self.archive["songs"][0]["sources"]["spotify_url"] = "https://open.spotify.com/track/real"
        self.archive["songs"][0]["title"] = "Perché è così"
        save_json(self.dir / "songs.json", self.archive)

    def generate(self, *argv: str) -> dict:
        return gm.run(gm.parse_args(["--date", "20261231", "--seed", "1", *argv]),
                      self.dir / "songs.json", self.dir / "history.json", self.dir / "matches")

    def test_dry_run_writes_nothing(self) -> None:
        self.generate("--dry-run")
        self.assertEqual({p.name for p in self.dir.iterdir()}, {"songs.json"})

    def test_files_overwrite_and_reset(self) -> None:
        match = self.generate()
        folder = self.dir / "matches"
        self.assertEqual(load_json(folder / "match_20261231.json"), match)
        self.assertIn("## 5. Il 7x30", (folder / "match_20261231_backup.md").read_text(encoding="utf-8"))
        urls = folder / "match_20261231_urls.txt"
        if urls.exists():
            self.assertNotIn("PLACEHOLDER", urls.read_text(encoding="utf-8"))
        with self.assertRaisesRegex(SarabandaError, "--force"):
            self.generate()
        # Replacing a match frees its songs, so the same seed gives the same match.
        self.assertEqual(self.generate("--force"), match)
        history = load_json(self.dir / "history.json")["used"]
        self.assertEqual(len(history), len(gm.iter_tracks(match["rounds"])))
        # Replacing the second match must not forget the first one.
        for _ in range(2):
            self.generate("--force", "--date", "20270101")
        history = load_json(self.dir / "history.json")["used"]
        self.assertEqual({e["match"] for e in history}, {"match_20261231", "match_20270101"})

    def test_next_match_never_replaces_one(self) -> None:
        folder, history = self.dir / "matches", self.dir / "history.json"
        paths = ("full", self.dir / "songs.json", history, folder)
        first, second = gm.create_next_match(*paths), gm.create_next_match(*paths)
        self.assertEqual(second["id"], f"{first['id']}_2")
        self.assertEqual(load_json(folder / f"{first['id']}.json"), first)
        self.assertEqual(load_json(folder / f"{second['id']}.json"), second)
        self.assertEqual({e["match"] for e in load_json(history)["used"]}, {first["id"], second["id"]})

    def test_simple_match(self) -> None:
        match = self.generate("--mode", "simple")
        self.assertEqual((match["mode"], list(match["rounds"])), ("simple", ["guess", "tiebreak"]))
        tracks = match["rounds"]["guess"]["tracks"]
        self.assertEqual(Counter(t["genre"] for t in tracks), Counter({g: 3 for g in GENRES}))
        everything = gm.iter_tracks(match["rounds"])
        self.assertEqual(len({t["song_id"] for t in everything}), 33)
        backup = (self.dir / "matches" / "match_20261231_backup.md").read_text(encoding="utf-8")
        self.assertIn("## Indovina la Canzone", backup)
        self.assertEqual(len(load_json(self.dir / "history.json")["used"]), 33)
        # The next one plays other songs.
        following = self.generate("--mode", "simple", "--date", "20270101")
        heard = {t["song_id"] for t in everything}
        self.assertFalse(heard & {t["song_id"] for t in following["rounds"]["guess"]["tracks"]})

    def test_the_previewed_match_is_the_one_created(self) -> None:
        self.archive["themes"] = {"all": {"label": "Tutti", "group": "Epoche", "years": [1900, 2100]}}
        save_json(self.dir / "songs.json", self.archive)
        paths = (self.dir / "songs.json", self.dir / "history.json")
        preview = gm.preview_match("all", 5, *paths)
        self.assertFalse((self.dir / "matches").exists())
        self.assertFalse((self.dir / "history.json").exists())
        match = gm.create_next_match("full", *paths, self.dir / "matches", "all", 5, preview["seed"])
        self.assertEqual(match["seed"], preview["seed"])
        self.assertEqual(match["themes"], ["Tutti"])
        self.assertEqual(preview["songs"], len(gm.iter_tracks(match["rounds"])))
        self.assertEqual(preview["rounds"]["7x30"], len(match["rounds"]["7x30"]["sets"]))
        self.assertIn("### Squadra 6", (self.dir / "matches" / f"{match['id']}_backup.md").read_text(encoding="utf-8"))

    def test_simple_match_names_its_round_in_errors(self) -> None:
        archive = make_archive(per_genre=2)
        with self.assertRaisesRegex(SarabandaError, r"Indovina la Canzone \(genere g0\): servono 3"):
            gm.build_rounds(archive, [], 1, "simple")

    def test_match_names(self) -> None:
        self.assertEqual(gm.parse_args(["--date", "20261231_2"]).date, "20261231_2")
        for bad in ("20261331", "20261231_", "20261231_1", "20261231_x", "../20261231"):
            with self.subTest(bad), mock.patch("sys.stderr"), self.assertRaises(SystemExit):
                gm.parse_args(["--date", bad])

    def test_reset_history(self) -> None:
        path = self.dir / "history.json"
        self.generate()
        for answer, expected in (("", False), ("n", False), ("s", True)):
            with mock.patch("builtins.input", return_value=answer):
                self.assertEqual(gm.reset_history(path, confirmed=False), expected)
            self.assertEqual(load_json(path)["used"] == [], expected)

    def test_bad_data_writes_nothing(self) -> None:
        def pause(a): a["songs"][0]["cues"][1]["pause_at"] = 1.0
        def comma(a): a["songs"][0]["cues"][1]["start_at"] = "28,0"
        def verse(a): del a["songs"][0]["cues"][1]["blind_verse"]["stop_after"]
        def twice(a): chart_of(a, "g0_11")["position"] = 1
        def source(a): del a["chart_source"]
        def year(a): del chart_of(a, "g0_10")["year"]
        def place(a): chart_of(a, "g0_10")["position"] = 0
        def shape(a): a["songs"][0]["chart"] = 5
        for damage in (pause, comma, verse, twice, source, year, place, shape):
            archive = copy.deepcopy(self.archive)
            damage(archive)
            save_json(self.dir / "songs.json", archive)
            with self.subTest(damage.__name__), self.assertRaisesRegex(SarabandaError, "da correggere"):
                self.generate()
            self.assertFalse((self.dir / "matches").exists())

    def test_bad_history(self) -> None:
        for broken in ({}, {"used": [{"key": "a#b"}]}):
            save_json(self.dir / "history.json", broken)
            with self.assertRaisesRegex(SarabandaError, "Storico non valido"):
                self.generate()

    def test_broken_json(self) -> None:
        (self.dir / "songs.json").write_text("{", encoding="utf-8")
        with self.assertRaisesRegex(SarabandaError, "JSON non valido"):
            self.generate()


class ApplyCuesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.archive = make_archive()
        self.archive["songs"][0]["cues"][1]["calibrated"] = True

    def patch(self, song_id: str, **cue) -> dict:
        return {"patches": [{"song_id": song_id, "cues": [cue]}]}

    def cue(self, archive: dict, song: int, cue_id: str) -> dict:
        return next(c for c in archive["songs"][song]["cues"] if c["id"] == cue_id)

    def test_partial_update_keeps_other_fields(self) -> None:
        original = copy.deepcopy(self.archive)
        result, changed, _ = apply_cues.apply_patch(
            self.archive, self.patch("g0_1", id="b1", pause_at=21.3, calibrated=True))
        cue = self.cue(result, 1, "b1")
        self.assertEqual((cue["start_at"], cue["pause_at"], cue["calibrated"]), (10.0, 21.3, True))
        self.assertEqual(cue["blind_verse"]["next_lyric"], "b")
        self.assertEqual(changed, ["g0_1#b1"])
        self.assertEqual(self.archive, original)

    def test_calibrated_cue_needs_force(self) -> None:
        patch = self.patch("g0_0", id="b1", pause_at=30.0)
        result, changed, skipped = apply_cues.apply_patch(self.archive, patch)
        self.assertEqual((changed, skipped), ([], ["g0_0#b1"]))
        self.assertEqual(result, self.archive)
        result, changed, _ = apply_cues.apply_patch(self.archive, patch, force=True)
        self.assertEqual(self.cue(result, 0, "b1")["pause_at"], 30.0)

    def test_new_cue(self) -> None:
        result, _, _ = apply_cues.apply_patch(
            self.archive, self.patch("g0_5", id="hook", rounds=["7x30"], start_at=42.0))
        self.assertEqual(self.cue(result, 5, "hook")["start_at"], 42.0)

    def test_first_new_cue_keeps_the_start_of_the_song(self) -> None:
        self.archive["songs"][5]["cues"] = []
        patch = self.patch("g0_5", id="t", label="Ritornello", rounds=["any"], start_at=42, pause_at=50)
        result, changed, _ = apply_cues.apply_patch(self.archive, patch)
        self.assertEqual([c["id"] for c in result["songs"][5]["cues"]], ["virtual", "t"])
        self.assertEqual(changed, ["g0_5#t"])
        self.assertIs(type(self.cue(result, 5, "t")["start_at"]), float)
        # An edit of the start itself adds nothing else.
        result, _, _ = apply_cues.apply_patch(self.archive, self.patch("g0_5", id="virtual", start_at=3.0))
        self.assertEqual([(c["id"], c["start_at"]) for c in result["songs"][5]["cues"]], [("virtual", 3.0)])

    def test_deleted_cue(self) -> None:
        result, changed, _ = apply_cues.apply_patch(self.archive, self.patch("g0_1", id="b1", deleted=True))
        self.assertEqual([c["id"] for c in result["songs"][1]["cues"]], ["intro", "b2"])
        self.assertEqual(changed, ["g0_1#b1"])
        self.assertEqual(apply_cues.apply_patch(self.archive, self.patch("g0_1", id="gone", deleted=True))[1], [])
        self.assertEqual(apply_cues.apply_patch(self.archive, self.patch("g0_0", id="b1", deleted=True))[2], ["g0_0#b1"])

    def test_invalid_patches(self) -> None:
        for patch in (
            {},
            self.patch("nope", id="b1"),
            self.patch("g0_1", start_at=1.0),
            self.patch("g0_1", id="new"),
            self.patch("g0_1", id="b1", pause_at=5.0),
            self.patch("g0_1", id="b1", rounds=["blind"]),
        ):
            with self.subTest(patch=patch), self.assertRaises(SarabandaError):
                apply_cues.apply_patch(self.archive, patch)


class ArchiveLayoutTest(unittest.TestCase):
    """The archive is edited by hand: saving a cue must not touch the rest of the file."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "songs.json"
        self.text = SONGS_PATH.read_text(encoding="utf-8")
        self.path.write_text(self.text, encoding="utf-8", newline="\n")
        self.songs = load_json(SONGS_PATH)["songs"]

    def save(self, song_id: str, *cues: dict) -> list[str]:
        """Save and return the lines that were not there before."""
        apply_cues.save_patch({"patches": [{"song_id": song_id, "cues": list(cues)}]}, True, songs_path=self.path)
        old = self.text.splitlines()
        return [line for line in self.path.read_text(encoding="utf-8").splitlines() if line not in old]

    def test_only_the_edited_cue_changes(self) -> None:
        song = next(s for s in self.songs if len(s["cues"]) > 1)
        added = self.save(song["id"], {"id": song["cues"][1]["id"], "pause_at": 99.5})
        self.assertEqual(len(added), 1)
        self.assertIn('"pause_at": 99.5', added[0])
        self.assertEqual(len(self.path.read_text(encoding="utf-8").splitlines()), len(self.text.splitlines()))

    def test_new_and_deleted_cue(self) -> None:
        song = next(s for s in self.songs if not s["cues"])
        added = self.save(song["id"], {"id": "t", "label": "Perché", "rounds": ["any"], "start_at": 42})
        self.assertEqual(len([line for line in added if '"start_at"' in line]), 2)
        self.assertIn('"label": "Perché"', added[-1])
        self.save(song["id"], {"id": "t", "deleted": True}, {"id": "virtual", "deleted": True})
        self.assertEqual(self.path.read_text(encoding="utf-8"), self.text)

    def test_nothing_is_written_when_the_layout_is_unknown(self) -> None:
        text = '{"songs": [{"id": "a", "cues": []}]}'
        self.path.write_text(text, encoding="utf-8")
        with self.assertRaisesRegex(SarabandaError, "formato inatteso"):
            self.save("a", {"id": "t", "rounds": ["any"], "start_at": 1.0})
        self.assertEqual(self.path.read_text(encoding="utf-8"), text)


class SaveCuesRequestTest(unittest.TestCase):
    """The console saves through the server, and only the console may do it."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "songs.json"
        self.path.write_text(SONGS_PATH.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
        save = apply_cues.save_patch
        patcher = mock.patch.object(serve, "save_patch", lambda patch, force: save(patch, force, songs_path=self.path))
        patcher.start()
        self.addCleanup(patcher.stop)
        silent = mock.patch.object(serve.Handler, "log_message")
        silent.start()
        self.addCleanup(silent.stop)
        self.server = serve.Server((serve.HOST, 0), serve.Handler)
        self.addCleanup(self.server.server_close)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)

    def post(self, body: bytes, origin: str | None = None) -> tuple[int, dict]:
        host = f"localhost:{self.server.server_port}"
        connection = http.client.HTTPConnection(serve.HOST, self.server.server_port, timeout=5)
        self.addCleanup(connection.close)
        connection.request("POST", "/api/save-cues", body, {"Host": host, "Origin": origin or f"http://{host}"})
        response = connection.getresponse()
        return response.status, json.loads(response.read())

    def test_save(self) -> None:
        song = next(s for s in load_json(self.path)["songs"] if s["cues"])
        cue_id = song["cues"][0]["id"]
        patch = {"patches": [{"song_id": song["id"], "cues": [{"id": cue_id, "start_at": 7}]}]}
        self.assertEqual(self.post(json.dumps(patch).encode()), (200, {"changed": [f"{song['id']}#{cue_id}"]}))
        saved = next(s for s in load_json(self.path)["songs"] if s["id"] == song["id"])
        self.assertEqual(saved["cues"][0]["start_at"], 7.0)

    def test_refused(self) -> None:
        before = self.path.read_bytes()
        self.assertEqual(self.post(b'{"patches": []}', origin="http://example.com")[0], 403)
        for body in (b"{", b"[]", b"{}", b'{"patches": [{"song_id": "nope", "cues": []}]}'):
            with self.subTest(body):
                status, answer = self.post(body)
                self.assertEqual(status, 500)
                self.assertTrue(answer["error"])
        self.assertEqual(self.path.read_bytes(), before)


class ValidateTest(unittest.TestCase):
    def test_detects_problems(self) -> None:
        archive = make_archive()
        archive["songs"][1]["id"] = "g0_0"
        archive["songs"][2]["genre"] = "nope"
        archive["songs"][3]["cues"][0]["pause_at"] = 0.0
        del archive["songs"][4]["title"]
        errors, _ = validate(archive, Path("missing"))
        text = "\n".join(errors)
        for expected in ("id duplicato: g0_0", "genere sconosciuto 'nope'", "pause_at deve",
                         "campi mancanti ['title']"):
            self.assertIn(expected, text)

    def test_warnings(self) -> None:
        archive = make_archive()
        del archive["songs"][0]["chart"]
        errors, warnings = validate(archive, Path("missing"))
        self.assertEqual(errors, [])
        self.assertTrue(any("'chart'" in w and "g0_0" in w for w in warnings))
        self.assertTrue(any("solo 6 anni" in w for w in warnings))
        self.assertTrue(any("MP3 mancante" in w for w in warnings))


if __name__ == "__main__":
    unittest.main()
