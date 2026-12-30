"""Merge the cues edited in the console into data/songs.json.

The console sends them to serve.py; from the command line they come from data/cues_patch.json,
and calibrated cues are safe unless --force is given.

Patch format (existing cues may list only the fields to change):
{"schema_version": "1.1",
 "patches": [{"song_id": "...", "cues": [{"id": "...", "start_at": 28.4, "calibrated": true},
                                         {"id": "...", "deleted": true}]}]}
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import sys
from pathlib import Path

from common import (
    CUES_PATCH_PATH,
    SONGS_PATH,
    Json,
    SarabandaError,
    load_json,
    setup_console,
    virtual_cue,
    write_text,
)
from validate_data import cue_errors


def apply_patch(archive: Json, patch: Json, force: bool = False) -> tuple[Json, list[str], list[str]]:
    """Return (new archive, changed keys, skipped keys). The input is not modified."""
    result = copy.deepcopy(archive)
    songs = {s["id"]: s for s in result["songs"]}
    changed: list[str] = []
    skipped: list[str] = []
    errors: list[str] = []

    if not isinstance(patch.get("patches"), list):
        raise SarabandaError("Patch non valida: manca la lista 'patches'")
    for item in patch["patches"]:
        song = songs.get(item.get("song_id"))
        if song is None:
            errors.append(f"brano inesistente: {item.get('song_id')}")
            continue
        if not song["cues"]:
            # So far it played from the beginning: a new cue adds to that one, it does not replace it.
            song["cues"].append(virtual_cue())
        for new in item.get("cues", []):
            if not new.get("id"):
                errors.append(f"{song['id']}: cue senza id")
                continue
            key = f"{song['id']}#{new['id']}"
            current = next((c for c in song["cues"] if c["id"] == new["id"]), None)
            if current is None:
                if new.get("deleted"):
                    continue  # Already gone.
                if "start_at" not in new or "rounds" not in new:
                    errors.append(f"{key}: una cue nuova richiede 'rounds' e 'start_at'")
                    continue
                current = {**virtual_cue(), "label": new["id"]}
                song["cues"].append(current)
            elif current.get("calibrated") and not force:
                skipped.append(key)
                continue
            if new.get("deleted"):
                song["cues"].remove(current)
                changed.append(key)
                continue
            current.update(copy.deepcopy(new))
            for field in ("start_at", "pause_at"):
                if type(current[field]) is int:  # JavaScript writes 30.0 as 30.
                    current[field] = float(current[field])
            errors.extend(f"{key}: {e}" for e in cue_errors(current))
            changed.append(key)

    if errors:
        raise SarabandaError("Patch non applicata:\n  - " + "\n  - ".join(errors))
    return result, changed, skipped


def _inline(value: object) -> str:
    """JSON on one line, spaced like the archive."""
    if isinstance(value, dict) and value:
        return "{ " + ", ".join(f"{json.dumps(k, ensure_ascii=False)}: {_inline(v)}" for k, v in value.items()) + " }"
    if isinstance(value, list):
        return "[" + ", ".join(map(_inline, value)) + "]"
    return json.dumps(value, ensure_ascii=False)


def with_cues(text: str, archive: Json) -> str:
    """Rewrite only the cues that changed, so that the hand-made layout of the file survives."""
    before = {s["id"]: s["cues"] for s in json.loads(text)["songs"]}
    for song in archive["songs"]:
        if song["cues"] == before.get(song["id"]):
            continue
        song_id = re.escape(json.dumps(song["id"], ensure_ascii=False))
        found = re.search(rf'"id": {song_id},[\s\S]*?\n([ \t]*)"cues": (?=\[)', text)
        if not found:
            raise SarabandaError("songs.json ha un formato inatteso: file non modificato")
        indent, start = found[1], found.end()
        _, end = json.JSONDecoder().raw_decode(text, start)
        rows = ",\n".join(f"{indent}  {_inline(cue)}" for cue in song["cues"])
        text = text[:start] + (f"[\n{rows}\n{indent}]" if rows else "[]") + text[end:]
    if json.loads(text) != archive:
        raise SarabandaError("songs.json ha un formato inatteso: file non modificato")
    return text


def save_patch(
    patch: Json, force: bool, dry_run: bool = False, songs_path: Path = SONGS_PATH
) -> tuple[list[str], list[str]]:
    """Merge the patch into the file. Return (changed keys, skipped keys)."""
    archive, changed, skipped = apply_patch(load_json(songs_path), patch, force)
    if changed and not dry_run:
        write_text(songs_path, with_cues(songs_path.read_text(encoding="utf-8"), archive))
    return changed, skipped


def run(
    force: bool, dry_run: bool, songs_path: Path = SONGS_PATH, patch_path: Path = CUES_PATCH_PATH
) -> tuple[list[str], list[str]]:
    return save_patch(load_json(patch_path), force, dry_run, songs_path)


def main(argv: list[str] | None = None) -> int:
    setup_console()
    parser = argparse.ArgumentParser(description="Applica cues_patch.json a songs.json.")
    parser.add_argument("--force", action="store_true", help="aggiorna anche le cue già calibrate")
    parser.add_argument("--dry-run", action="store_true", help="mostra le modifiche senza scrivere")
    args = parser.parse_args(argv)
    try:
        changed, skipped = run(args.force, args.dry_run)
    except SarabandaError as exc:
        print(f"Errore: {exc}", file=sys.stderr)
        return 1
    print(f"Cue aggiornate: {len(changed)}" + (" (prova, nessun file scritto)" if args.dry_run else ""))
    for key in changed:
        print(f"  {key}")
    if skipped:
        print(f"Già calibrate, non toccate: {len(skipped)} (usa --force per aggiornarle)")
        for key in skipped:
            print(f"  {key}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
