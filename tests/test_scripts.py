"""Tests for the preparation scripts. Run: python -m unittest discover -s tests"""

from __future__ import annotations

import copy
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import apply_cues  # noqa: E402
import generate_match as gm  # noqa: E402
from common import (  # noqa: E402
    HIT_PARADE_PATH,
    SONGS_PATH,
    SarabandaError,
    cues_for_round,
    load_json,
    save_json,
)
from validate_data import validate  # noqa: E402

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


def make_archive(per_genre: int = 12, blind_per_genre: int = 2) -> dict:
    songs = []
    for genre in GENRES:
        for n in range(per_genre):
            cues = [make_cue("intro", ["any"])]
            if n < blind_per_genre:
                cues += [make_blind("b1"), make_blind("b2")]
            songs.append({
                "id": f"{genre}_{n}", "title": f"T{n}", "artist": "A", "genre": genre,
                "year": 2000, "difficulty": 1, "fast_intro": True, "active": True, "cues": cues,
                "sources": {"local_file": "x.mp3", "spotify_url": "https://open.spotify.com/track/PLACEHOLDER"},
            })
    return {"schema_version": "1.1", "genres": {g: {"label": g, "color": "#fff"} for g in GENRES},
            "songs": songs}


def make_pairs(count: int = 6) -> dict:
    return {"pairs": [
        {"id": f"p{i}", "year": 1990 + i, "chart": "FIMI",
         "song_a": {"song_id": f"g{i}_10", "peak": 1}, "song_b": {"song_id": f"g{i}_11", "peak": 5}}
        for i in range(count)
    ]}


class MatchAssertions(unittest.TestCase):
    def assert_valid_match(self, rounds: dict, genres: list[str]) -> None:
        ids = [t["song_id"] for t in gm.iter_tracks(rounds)]
        self.assertEqual(len(ids), len(set(ids)), "duplicated song")
        self.assertEqual(Counter(t["genre"] for t in rounds["warmup"]["tracks"]),
                         Counter({g: 1 for g in genres}))
        self.assertEqual(len(rounds["blind_verse"]["tracks"]), 6)
        self.assertIn(len(rounds["hit_parade"]["challenges"]), (4, 5))
        self.assertEqual(list(rounds["cross_genre"]["pools"]), genres)
        for genre, pool in rounds["cross_genre"]["pools"].items():
            self.assertIn(len(pool), (2, 3))
            self.assertEqual({t["genre"] for t in pool}, {genre})
        self.assertEqual(len(rounds["7x30"]["tracks"]), 10)
        self.assertEqual(len(rounds["tiebreak"]["tracks"]), 3)
        for track in gm.iter_tracks(rounds):
            self.assertIn(track["cue_id"], [c["id"] for c in track["cues"]])
        for track in rounds["blind_verse"]["tracks"]:
            cue = next(c for c in track["cues"] if c["id"] == track["cue_id"])
            self.assertIsNotNone(cue["pause_at"])
            self.assertTrue(cue["blind_verse"]["next_lyric"])


class RealArchiveTest(MatchAssertions):
    @classmethod
    def setUpClass(cls) -> None:
        cls.archive = load_json(SONGS_PATH)
        cls.pairs = load_json(HIT_PARADE_PATH)

    def test_200_seeds(self) -> None:
        for seed in range(200):
            with self.subTest(seed=seed):
                rounds = build(self.archive, self.pairs, [], seed, allow_unverified=True)
                self.assert_valid_match(rounds, list(self.archive["genres"]))

    def test_second_match_recycles_with_other_cues(self) -> None:
        first = build(self.archive, self.pairs, [], 1, allow_unverified=True)
        used = gm.updated_history([], first, "m1")
        second = build(self.archive, self.pairs, used, 2, allow_unverified=True)
        self.assert_valid_match(second, list(self.archive["genres"]))
        reused = {f"{t['song_id']}#{t['cue_id']}" for t in second["blind_verse"]["tracks"]}
        reused &= {e["key"] for e in used}
        self.assertEqual(len(reused), 4)  # Only 2 of the 6 songs have a second cut.

    def test_seed_still_matters_with_full_history(self) -> None:
        first = build(self.archive, self.pairs, [], 1, allow_unverified=True)
        used = gm.updated_history([], first, "m1")
        finals = {
            frozenset(t["song_id"] for t in
                      build(self.archive, self.pairs, used, s, allow_unverified=True)["7x30"]["tracks"])
            for s in range(10)
        }
        self.assertGreater(len(finals), 1)

    def test_archive_has_no_errors(self) -> None:
        errors, _ = validate(self.archive, self.pairs, ROOT / "data")
        self.assertEqual(errors, [])


class GeneratorTest(MatchAssertions):
    def test_large_archive_uses_extra_songs(self) -> None:
        rounds = build(make_archive(), make_pairs(), [], 1)
        self.assert_valid_match(rounds, GENRES)
        self.assertEqual(len(rounds["hit_parade"]["challenges"]), 5)
        self.assertTrue(all(len(p) == 3 for p in rounds["cross_genre"]["pools"].values()))

    def test_same_seed_same_match(self) -> None:
        a, b, c = (build(make_archive(), make_pairs(), [], s) for s in (7, 7, 8))
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_unheard_songs_come_first(self) -> None:
        archive = make_archive(per_genre=14)
        first = build(archive, make_pairs(10), [], 1)
        used = gm.updated_history([], first, "m1")
        second = build(archive, make_pairs(10), used, 2)
        heard = {t["song_id"] for t in gm.iter_tracks(first)}
        self.assertFalse(heard & {t["song_id"] for t in second["blind_verse"]["tracks"]})
        self.assertFalse(heard & {c[k]["song_id"] for c in second["hit_parade"]["challenges"]
                                  for k in ("song_a", "song_b")})

    def test_scarce_songs_are_kept_for_their_rounds(self) -> None:
        archive, pairs = make_archive(per_genre=14), make_pairs(10)
        scarce = {p[k]["song_id"] for p in pairs["pairs"] for k in ("song_a", "song_b")}
        scarce |= {s["id"] for s in archive["songs"] if len(s["cues"]) > 1}
        for seed in range(30):
            rounds = build(archive, pairs, [], seed)
            others = [
                *rounds["warmup"]["tracks"], *rounds["7x30"]["tracks"], *rounds["tiebreak"]["tracks"],
                *(t for pool in rounds["cross_genre"]["pools"].values() for t in pool),
            ]
            self.assertFalse(scarce & {t["song_id"] for t in others})

    def test_calibrated_blind_cue_preferred(self) -> None:
        archive = make_archive()
        for song in archive["songs"]:
            for cue in song["cues"]:
                cue["calibrated"] = cue["id"] == "b2"
        rounds = build(archive, make_pairs(), [], 3)
        self.assertEqual({t["cue_id"] for t in rounds["blind_verse"]["tracks"]}, {"b2"})

    def test_calibrated_cue_beats_unheard_rough_cue(self) -> None:
        archive = make_archive()
        blind = [s for s in archive["songs"] if len(s["cues"]) > 1]
        for song in blind[:6]:
            song["cues"][1]["calibrated"] = True
        used = [{"key": f"{s['id']}#b1", "match": "m1"} for s in blind[:6]]
        rounds = build(archive, make_pairs(), used, 3)
        self.assertEqual({(t["song_id"], t["cue_id"]) for t in rounds["blind_verse"]["tracks"]},
                         {(s["id"], "b1") for s in blind[:6]})

    def test_missing_songs_are_reported(self) -> None:
        with self.assertRaisesRegex(SarabandaError, "Strofa cieca.*servono 6.*disponibili 0"):
            build(make_archive(blind_per_genre=0), make_pairs(), [], 1)
        archive = make_archive()
        archive["songs"] = [s for s in archive["songs"] if s["genre"] != "g9" or s["id"] == "g9_5"]
        with self.assertRaisesRegex(SarabandaError, "genere g9"):
            build(archive, make_pairs(), [], 1)

    def test_unverified_pairs(self) -> None:
        for bad_peak in (None, 1, 0, True):
            pairs = make_pairs(4)
            pairs["pairs"][0]["song_b"]["peak"] = bad_peak
            with self.subTest(peak=bad_peak), self.assertRaisesRegex(SarabandaError, "allow-unverified"):
                build(make_archive(), pairs, [], 1)
            rounds = build(make_archive(), pairs, [], 1, allow_unverified=True)
            winners = {c["pair_id"]: c["winner"] for c in rounds["hit_parade"]["challenges"]}
            self.assertEqual(winners, {"p0": None, "p1": "a", "p2": "a", "p3": "a"})

    def test_lower_peak_wins(self) -> None:
        pairs = make_pairs(4)
        for pair in pairs["pairs"]:
            pair["song_a"]["peak"] = 9
        rounds = build(make_archive(), pairs, [], 1)
        self.assertEqual({c["winner"] for c in rounds["hit_parade"]["challenges"]}, {"b"})

    def test_inactive_and_slow_songs(self) -> None:
        archive = make_archive()
        for song in archive["songs"]:
            song["active"] = not song["id"].endswith("_4")
            song["fast_intro"] = not song["id"].endswith("_5")
        rounds = build(archive, make_pairs(), [], 1)
        self.assertFalse([t for t in gm.iter_tracks(rounds) if t["song_id"].endswith("_4")])
        self.assertFalse([t for t in rounds["7x30"]["tracks"] if t["song_id"].endswith("_5")])

    def test_cue_rules(self) -> None:
        song = {"id": "s", "cues": []}
        self.assertEqual(cues_for_round(song, "7x30")[0]["start_at"], 0.0)
        self.assertEqual(cues_for_round(song, "blind_verse"), [])
        song = {"id": "s", "cues": [make_cue("i", ["any"]), make_blind("b")]}
        self.assertEqual([c["id"] for c in cues_for_round(song, "blind_verse")], ["b"])
        self.assertEqual([c["id"] for c in cues_for_round(song, "warmup")], ["i"])
        only_blind = {"id": "s", "cues": [make_blind("b")]}
        self.assertEqual(cues_for_round(only_blind, "warmup"), [])
        self.assertEqual(cues_for_round(only_blind, "hit_parade")[0]["id"], "virtual")

    def test_history_keeps_older_matches(self) -> None:
        rounds = build(make_archive(), make_pairs(), [], 1)
        first = gm.iter_tracks(rounds)[0]
        key = f"{first['song_id']}#{first['cue_id']}"
        entries = gm.updated_history([{"key": key, "match": "old"}], rounds, "new")
        entries = gm.updated_history(entries, rounds, "new")  # Same match replaced.
        self.assertEqual([e["match"] for e in entries if e["key"] == key], ["old", "new"])

    def test_clock(self) -> None:
        self.assertEqual(gm._clock(38.5), "00:38.5")
        self.assertEqual(gm._clock(59.96), "01:00.0")


class FilesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.archive = make_archive()
        self.archive["songs"][0]["sources"]["spotify_url"] = "https://open.spotify.com/track/real"
        self.archive["songs"][0]["title"] = "Perché è così"
        save_json(self.dir / "songs.json", self.archive)
        save_json(self.dir / "hp.json", make_pairs())

    def generate(self, *argv: str) -> dict:
        return gm.run(gm.parse_args(["--date", "20261231", "--seed", "1", *argv]),
                      self.dir / "songs.json", self.dir / "hp.json",
                      self.dir / "history.json", self.dir / "matches")

    def test_dry_run_writes_nothing(self) -> None:
        self.generate("--dry-run")
        self.assertEqual({p.name for p in self.dir.iterdir()}, {"songs.json", "hp.json"})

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

    def test_reset_history(self) -> None:
        path = self.dir / "history.json"
        self.generate()
        for answer, expected in (("", False), ("n", False), ("s", True)):
            with mock.patch("builtins.input", return_value=answer):
                self.assertEqual(gm.reset_history(path, confirmed=False), expected)
            self.assertEqual(load_json(path)["used"] == [], expected)

    def test_bad_data_writes_nothing(self) -> None:
        def pause(a, p): a["songs"][0]["cues"][1]["pause_at"] = 1.0
        def comma(a, p): a["songs"][0]["cues"][1]["start_at"] = "28,0"
        def verse(a, p): del a["songs"][0]["cues"][1]["blind_verse"]["stop_after"]
        def twice(a, p): p["pairs"][0]["song_b"]["song_id"] = p["pairs"][0]["song_a"]["song_id"]
        def chart(a, p): p["pairs"][0]["chart"] = None
        def year(a, p): del p["pairs"][0]["year"]
        def ghost(a, p): del p["pairs"][0]["song_a"]["song_id"]
        for damage in (pause, comma, verse, twice, chart, year, ghost):
            archive, pairs = copy.deepcopy(self.archive), make_pairs()
            damage(archive, pairs)
            save_json(self.dir / "songs.json", archive)
            save_json(self.dir / "hp.json", pairs)
            with self.subTest(damage.__name__), self.assertRaisesRegex(SarabandaError, "da correggere"):
                self.generate()
            self.assertFalse((self.dir / "matches").exists())

    def test_missing_peak_and_bad_history(self) -> None:
        pairs = make_pairs(4)
        del pairs["pairs"][0]["song_a"]["peak"]
        save_json(self.dir / "hp.json", pairs)
        self.generate("--allow-unverified", "--dry-run")
        for broken in ({}, {"used": [{"key": "a#b"}]}):
            save_json(self.dir / "history.json", broken)
            with self.assertRaisesRegex(SarabandaError, "Storico non valido"):
                self.generate("--allow-unverified")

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


class ValidateTest(unittest.TestCase):
    def test_detects_problems(self) -> None:
        archive, pairs = make_archive(), make_pairs()
        archive["songs"][1]["id"] = "g0_0"
        archive["songs"][2]["genre"] = "nope"
        archive["songs"][3]["cues"][0]["pause_at"] = 0.0
        del archive["songs"][4]["title"]
        pairs["pairs"][0]["song_a"]["song_id"] = "ghost"
        errors, _ = validate(archive, pairs, Path("missing"))
        text = "\n".join(errors)
        for expected in ("id duplicato: g0_0", "genere sconosciuto 'nope'", "pause_at deve",
                         "campi mancanti ['title']", "brano inesistente ghost"):
            self.assertIn(expected, text)

    def test_warnings(self) -> None:
        pairs = make_pairs()
        pairs["pairs"][1]["song_a"]["peak"] = None
        errors, warnings = validate(make_archive(), pairs, Path("missing"))
        self.assertEqual(errors, [])
        self.assertTrue(any(w.startswith("p1:") for w in warnings))
        self.assertTrue(any("MP3 mancante" in w for w in warnings))


if __name__ == "__main__":
    unittest.main()
