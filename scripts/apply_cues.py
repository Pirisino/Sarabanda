"""Merge data/cues_patch.json into data/songs.json, keeping calibrated cues safe.

Patch format (existing cues may list only the fields to change):
{"schema_version": "1.1",
 "patches": [{"song_id": "...", "cues": [{"id": "...", "start_at": 28.4, "calibrated": true}]}]}
"""

from __future__ import annotations

import argparse
import copy
import sys
from pathlib import Path

from common import (
    CUES_PATCH_PATH,
    SONGS_PATH,
    Json,
    SarabandaError,
    load_json,
    save_json,
    setup_console,
    virtual_cue,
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
        for new in item.get("cues", []):
            if not new.get("id"):
                errors.append(f"{song['id']}: cue senza id")
                continue
            key = f"{song['id']}#{new['id']}"
            current = next((c for c in song["cues"] if c["id"] == new["id"]), None)
            if current is None:
                if "start_at" not in new or "rounds" not in new:
                    errors.append(f"{key}: una cue nuova richiede 'rounds' e 'start_at'")
                    continue
                current = {**virtual_cue(), "label": new["id"]}
                song["cues"].append(current)
            elif current.get("calibrated") and not force:
                skipped.append(key)
                continue
            current.update(copy.deepcopy(new))
            errors.extend(f"{key}: {e}" for e in cue_errors(current))
            changed.append(key)

    if errors:
        raise SarabandaError("Patch non applicata:\n  - " + "\n  - ".join(errors))
    return result, changed, skipped


def run(
    force: bool, dry_run: bool, songs_path: Path = SONGS_PATH, patch_path: Path = CUES_PATCH_PATH
) -> tuple[list[str], list[str]]:
    archive, changed, skipped = apply_patch(load_json(songs_path), load_json(patch_path), force)
    if changed and not dry_run:
        save_json(songs_path, archive)
    return changed, skipped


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
