#!/usr/bin/env python3
"""Write /config/www/daybreak-home.json for the Daybreak Home board.

Stdlib only. Argument 1 is base64 JSON from the Home Assistant shell_command
template. The webhook id is not in that payload. It is read from
/config/secrets.yaml key daybreak_home_webhook and must be one path segment:
letters, digits, "_" and "-".

Light names are cleaned here: drop a leading "Elgato " and a trailing 4-character
serial that contains a digit.
  Elgato Key Light Mini F884 -> Key Light Mini
  Elgato Key Light 7897      -> Key Light
  El Gato Key Light          -> El Gato Key Light

cams_updated is kept from the previous file when this payload leaves it blank.
The cams directory is created if needed. The JSON write is atomic.

`--mark <slug>` records a sha1 of the current still. A later write with
snapshot_slug hashes the jpeg again. snapshot_time moves only when that
hash differs from the snapshot_hash already stored for the camera. The
first time there is no stored hash, an existing snapshot_time is kept
and the hash is recorded. A successful snapshot with no previous time
records the current time. A missing jpeg sets snapshot_ok false and
keeps the last still time.
"""

import base64
import fcntl
import hashlib
import json
import os
import sys
import tempfile
from datetime import datetime

WWW_DIR = "/config/www"
CAMS_DIR = "/config/www/daybreak-cams"
OUT_PATH = "/config/www/daybreak-home.json"
SECRETS_PATH = "/config/secrets.yaml"
SECRET_KEY = "daybreak_home_webhook"


def read_secret(path, key):
    """Return a single-line secrets.yaml scalar, or '' if the key is absent."""
    try:
        with open(path, "r", encoding="utf-8") as fh:
            text = fh.read()
    except OSError:
        return ""
    if text.startswith("\ufeff"):
        text = text[1:]
    prefix = key + ":"
    for line in text.splitlines():
        raw = line.strip()
        if not raw or raw.startswith("#") or raw.startswith("-"):
            continue
        if not raw.startswith(prefix):
            continue
        val = raw[len(prefix):].strip()
        if not val or val[0] in ">|":
            return ""
        if val[0] in "\"'":
            quote = val[0]
            out = []
            i = 1
            while i < len(val):
                ch = val[i]
                if ch == "\\" and quote == '"' and i + 1 < len(val):
                    out.append(val[i + 1])
                    i += 2
                    continue
                if ch == quote:
                    return "".join(out).strip()
                out.append(ch)
                i += 1
            return "".join(out).strip()
        if " #" in val:
            val = val.split(" #", 1)[0]
        return val.strip()
    return ""


def webhook_ok(value):
    if not value or len(value) > 128:
        return False
    for ch in value:
        if not (("A" <= ch <= "Z") or ("a" <= ch <= "z") or ("0" <= ch <= "9") or ch in "_-"):
            return False
    return True


def clean_light_name(name):
    if not isinstance(name, str):
        return ""
    original = " ".join(name.split())
    text = original
    if text.lower().startswith("elgato "):
        text = text[7:].strip()
    parts = text.split(" ") if text else []
    if parts:
        tail = parts[-1]
        if (
            len(tail) == 4
            and tail.isalnum()
            and any("0" <= ch <= "9" for ch in tail)
        ):
            parts = parts[:-1]
            text = " ".join(parts).strip()
    return text or original


def as_list(value):
    return value if isinstance(value, list) else []


def clean_thermostats(items):
    out = []
    for item in as_list(items):
        if not isinstance(item, dict):
            continue
        if item.get("key") not in ("upstairs", "downstairs"):
            continue
        out.append(item)
    return out


def clean_lights(items):
    out = []
    for item in as_list(items):
        if not isinstance(item, dict):
            continue
        row = dict(item)
        row["name"] = clean_light_name(row.get("name"))
        out.append(row)
    return out


def slug_ok(slug):
    if not isinstance(slug, str) or not slug or len(slug) > 64:
        return False
    for ch in slug:
        if not (("a" <= ch <= "z") or ("0" <= ch <= "9") or ch == "_"):
            return False
    return True


def jpg_path(slug):
    return os.path.join(CAMS_DIR, slug + ".jpg")


def marker_path(slug):
    return os.path.join(CAMS_DIR, "." + slug + ".before")


def file_hash(path):
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError:
        return None
    if not data:
        return None
    return hashlib.sha1(data).hexdigest()


def hash_ok(value):
    if not isinstance(value, str) or len(value) != 40:
        return False
    for ch in value:
        if ch not in "0123456789abcdef":
            return False
    return True


def mark_slug(slug):
    if not slug_ok(slug):
        sys.stderr.write("invalid snapshot slug\n")
        return 2
    os.makedirs(CAMS_DIR, exist_ok=True)
    digest = file_hash(jpg_path(slug)) or ""
    atomic_write(marker_path(slug), digest + "\n")
    return 0


def consume_marker(slug):
    path = marker_path(slug)
    try:
        with open(path, "r", encoding="utf-8") as fh:
            raw = fh.read().strip()
    except OSError:
        return None
    try:
        os.unlink(path)
    except OSError:
        pass
    return raw if hash_ok(raw) else ""


def prev_cams(prev):
    found = {}
    if not isinstance(prev, dict):
        return found
    for item in as_list(prev.get("cams")):
        if isinstance(item, dict) and isinstance(item.get("slug"), str):
            found[item["slug"]] = item
    return found


def clean_cams(items, prev, attempt_slug):
    old = prev_cams(prev)
    out = []
    for item in as_list(items):
        if not isinstance(item, dict):
            continue
        slug = item.get("slug")
        if not slug_ok(slug):
            continue
        prior = old.get(slug, {})
        snap_time = prior.get("snapshot_time") if isinstance(prior.get("snapshot_time"), str) else None
        snap_hash = prior.get("snapshot_hash") if hash_ok(prior.get("snapshot_hash")) else None
        snap_ok = prior.get("snapshot_ok")
        if snap_ok is not False:
            snap_ok = True
        if attempt_slug == slug:
            consume_marker(slug)
            after = file_hash(jpg_path(slug))
            if after is None:
                snap_ok = False
            else:
                snap_ok = True
                if snap_hash is None:
                    snap_hash = after
                    if not snap_time:
                        snap_time = datetime.now().astimezone().isoformat(timespec="seconds")
                elif after != snap_hash:
                    snap_time = datetime.now().astimezone().isoformat(timespec="seconds")
                    snap_hash = after
        event = item.get("last_event")
        if event not in ("Doorbell", "Motion"):
            event = None
        event_time = item.get("last_event_time") if isinstance(item.get("last_event_time"), str) else None
        if event is None:
            event_time = None
        name = item.get("name") if isinstance(item.get("name"), str) and item.get("name").strip() else slug
        out.append({
            "slug": slug,
            "name": name.strip(),
            "last_event": event,
            "last_event_time": event_time,
            "snapshot_time": snap_time,
            "snapshot_hash": snap_hash,
            "snapshot_ok": snap_ok,
        })
    return out


def pick_cams_updated(payload, prev):
    raw = payload.get("cams_updated") if isinstance(payload, dict) else None
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    if isinstance(prev, dict):
        old = prev.get("cams_updated")
        if isinstance(old, str) and old.strip():
            return old.strip()
    return None


def read_prev(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def atomic_write(path, text):
    directory = os.path.dirname(path)
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".daybreak-home.", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
        dirfd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(dirfd)
        finally:
            os.close(dirfd)
    except Exception:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass
        raise


def write_payload(data):
    secret = read_secret(SECRETS_PATH, SECRET_KEY)
    if not webhook_ok(secret):
        secret = ""
    attempt = data.get("snapshot_slug")
    if not slug_ok(attempt):
        attempt = ""

    def build():
        prev = read_prev(OUT_PATH)
        updated = data.get("updated")
        return {
            "schema_version": 1,
            "updated": updated if isinstance(updated, str) else "",
            "home_webhook": secret,
            "cams_updated": pick_cams_updated(data, prev),
            "thermostats": clean_thermostats(data.get("thermostats")),
            "lights": clean_lights(data.get("lights")),
            "cams": clean_cams(data.get("cams"), prev, attempt),
        }

    os.makedirs(CAMS_DIR, exist_ok=True)
    lock_path = os.path.join(CAMS_DIR, ".write.lock")
    with open(lock_path, "a", encoding="utf-8") as lockf:
        fcntl.flock(lockf, fcntl.LOCK_EX)
        try:
            out = build()
            atomic_write(OUT_PATH, json.dumps(out, ensure_ascii=False, indent=2) + "\n")
        finally:
            fcntl.flock(lockf, fcntl.LOCK_UN)
    if not secret:
        sys.stderr.write("daybreak_home_webhook missing from secrets.yaml\n")
        return 1
    return 0


def main(argv):
    if len(argv) == 3 and argv[1] == "--mark":
        return mark_slug(argv[2])
    if len(argv) != 2 or not str(argv[1]).strip():
        sys.stderr.write("usage: daybreak_home_write.py <base64-json>\n")
        return 2
    raw_b64 = "".join(str(argv[1]).split())
    try:
        raw = base64.b64decode(raw_b64, validate=False)
        data = json.loads(raw.decode("utf-8"))
    except Exception:
        sys.stderr.write("payload is not base64 JSON\n")
        return 2
    if not isinstance(data, dict):
        sys.stderr.write("payload must be a JSON object\n")
        return 2
    try:
        return write_payload(data)
    except Exception:
        sys.stderr.write("could not write daybreak-home.json\n")
        return 1


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception:
        sys.stderr.write("daybreak_home_write failed\n")
        sys.exit(1)
