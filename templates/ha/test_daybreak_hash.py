#!/usr/bin/env python3
"""Picture time moves only when the jpeg bytes change."""

import hashlib
import importlib.util
import json
import os
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WRITER = os.path.join(ROOT, "templates", "ha", "daybreak_home_write.py")


def fail(msg):
    raise SystemExit(msg)


def load_writer():
    spec = importlib.util.spec_from_file_location("daybreak_home_write", WRITER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def cam(out, slug):
    return [row for row in out["cams"] if row["slug"] == slug][0]


def write_jpg(path, data, mtime):
    with open(path, "wb") as fh:
        fh.write(data)
    os.utime(path, (mtime, mtime))


def main():
    mod = load_writer()
    tmp = tempfile.mkdtemp(prefix="daybreak-hash-")
    cams = os.path.join(tmp, "cams")
    os.makedirs(cams)
    mod.CAMS_DIR = cams
    mod.OUT_PATH = os.path.join(tmp, "daybreak-home.json")
    mod.SECRETS_PATH = os.path.join(tmp, "secrets.yaml")
    with open(mod.SECRETS_PATH, "w", encoding="utf-8") as fh:
        fh.write('daybreak_home_webhook: "abc_DEF-123"\n')

    kept = "2026-12-08T18:40:00-05:00"
    same = b"same-picture"
    newer = b"newer-picture"
    payload = {
        "schema_version": 1,
        "updated": kept,
        "cams_updated": kept,
        "snapshot_slug": "garage",
        "thermostats": [],
        "lights": [],
        "cams": [{"slug": "garage", "name": "Garage", "last_event": None, "last_event_time": None}],
    }
    jpg = os.path.join(cams, "garage.jpg")
    write_jpg(jpg, same, 1_700_000_000)
    seed = {
        "schema_version": 1,
        "cams": [{
            "slug": "garage",
            "name": "Garage",
            "last_event": None,
            "last_event_time": None,
            "snapshot_time": kept,
            "snapshot_ok": True,
        }],
    }
    with open(mod.OUT_PATH, "w", encoding="utf-8") as fh:
        json.dump(seed, fh)

    if mod.mark_slug("garage") != 0:
        fail("mark")
    write_jpg(jpg, same, 1_800_000_000)
    if mod.write_payload(payload) != 0:
        fail("first hash write")
    with open(mod.OUT_PATH, encoding="utf-8") as fh:
        out = json.load(fh)
    row = cam(out, "garage")
    if row["snapshot_time"] != kept:
        fail("missing stored hash jumped the time: %r" % row["snapshot_time"])
    if row["snapshot_hash"] != hashlib.sha1(same).hexdigest():
        fail("hash not stored: %r" % row.get("snapshot_hash"))

    if mod.mark_slug("garage") != 0:
        fail("mark same")
    write_jpg(jpg, same, 1_900_000_000)
    if mod.write_payload(payload) != 0:
        fail("same bytes write")
    with open(mod.OUT_PATH, encoding="utf-8") as fh:
        out = json.load(fh)
    row = cam(out, "garage")
    if row["snapshot_time"] != kept:
        fail("same bytes moved the time: %r" % row["snapshot_time"])
    if row["snapshot_hash"] != hashlib.sha1(same).hexdigest():
        fail("same bytes changed the hash")

    if mod.mark_slug("garage") != 0:
        fail("mark new")
    write_jpg(jpg, newer, 2_000_000_000)
    if mod.write_payload(payload) != 0:
        fail("new bytes write")
    with open(mod.OUT_PATH, encoding="utf-8") as fh:
        out = json.load(fh)
    row = cam(out, "garage")
    if row["snapshot_time"] in (None, kept):
        fail("new bytes left the time: %r" % row["snapshot_time"])
    if row["snapshot_hash"] != hashlib.sha1(newer).hexdigest():
        fail("new hash %r" % row.get("snapshot_hash"))
    if row["snapshot_ok"] is not True:
        fail("new picture should stay ok")
    moved = row["snapshot_time"]

    os.remove(jpg)
    if mod.mark_slug("garage") != 0:
        fail("mark missing")
    if mod.write_payload(payload) != 0:
        fail("missing file write")
    with open(mod.OUT_PATH, encoding="utf-8") as fh:
        out = json.load(fh)
    row = cam(out, "garage")
    if row["snapshot_ok"] is not False:
        fail("missing jpeg should fail the snapshot")
    if row["snapshot_time"] != moved:
        fail("missing jpeg changed the time: %r" % row["snapshot_time"])
    if row["snapshot_hash"] != hashlib.sha1(newer).hexdigest():
        fail("missing jpeg dropped the hash")

    # A camera with no previous time gets one on its first successful still.
    side_jpg = os.path.join(cams, "side.jpg")
    write_jpg(side_jpg, b"first-side", 2_100_000_000)
    first = dict(payload)
    first["snapshot_slug"] = "side"
    first["cams"] = list(payload["cams"]) + [{
        "slug": "side",
        "name": "Side",
        "last_event": None,
        "last_event_time": None,
    }]
    if mod.mark_slug("side") != 0:
        fail("mark first camera")
    if mod.write_payload(first) != 0:
        fail("first camera write")
    with open(mod.OUT_PATH, encoding="utf-8") as fh:
        out = json.load(fh)
    row = cam(out, "side")
    if not row["snapshot_time"]:
        fail("first snapshot left the time empty")
    if row["snapshot_hash"] != hashlib.sha1(b"first-side").hexdigest():
        fail("first snapshot hash %r" % row.get("snapshot_hash"))
    if row["snapshot_ok"] is not True:
        fail("first snapshot should be ok")
    started = row["snapshot_time"]

    if mod.mark_slug("side") != 0:
        fail("mark first camera again")
    write_jpg(side_jpg, b"first-side", 2_200_000_000)
    if mod.write_payload(first) != 0:
        fail("repeat first camera")
    with open(mod.OUT_PATH, encoding="utf-8") as fh:
        out = json.load(fh)
    row = cam(out, "side")
    if row["snapshot_time"] != started:
        fail("unchanged first picture moved the time: %r" % row["snapshot_time"])
    print("hash times ok")


if __name__ == "__main__":
    main()
