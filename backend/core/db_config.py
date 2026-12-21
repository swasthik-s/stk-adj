"""
db_config.py — where the app keeps its database connection settings.

The Database page writes a small JSON file on this PC, so the choice survives
restarts and does not depend on environment variables. DATABASE_URL,
SUPABASE_DB_URL, MONGODB_URI and MONGODB_DATABASE still work as the first-run
defaults.

    mode          offline | cloud
    uri           connection string: postgresql:// (Supabase master) or mongodb+srv://
    database      database name inside a MongoDB cluster
    local_uri     local PostgreSQL on this PC (quick reads and writes)
    sync          true | false: mirror local changes to Supabase in the background
    sync_seconds  seconds between sync cycles

When local_uri is a reachable PostgreSQL, the app reads and writes it, and the
sync worker copies every change to Supabase (uri). Supabase stays the master.

Cloud hosting (Vercel) gives the service a read-only file system. When the
settings file cannot be written, the same settings are kept in memory and in
the `stox_app_config` table of the PostgreSQL database. The desktop keeps its
file, so nothing changes there.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

CONFIG_PATH = Path(
    os.getenv("STK_DB_CONFIG")
    or (Path.home() / ".stk-adj" / "database.json")
)

MODES = ("offline", "cloud")
POSTGRES_PREFIXES = ("postgres://", "postgresql://")
DEFAULT_LOCAL_URI = "postgresql://postgres@127.0.0.1:5433/stkadj"

# Table in the cloud database that holds the settings when no file can be written.
APP_TABLE = "stox_app_config"
APP_KEY = "config"
DB_CACHE_TTL = 10.0
SAVED_KEYS = ("mode", "uri", "database", "local_uri", "sync", "sync_seconds",
              "company", "features", "setup_complete")

# Per-process cache of the database settings: uri -> (read time, settings).
_DB_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
# Settings saved when the file is not writable, so this process keeps them.
_OVERLAY: dict[str, Any] = {}


def _env(name: str) -> str:
    return os.getenv(name, "").strip()


def engine(uri: str) -> str:
    """Which database the connection string points at."""
    if not uri:
        return ""
    if uri.startswith(POSTGRES_PREFIXES):
        return "postgres"
    if uri.startswith("mongodb"):
        return "mongo"
    return "unknown"


def _file() -> Path:
    return CONFIG_PATH


def defaults() -> dict[str, Any]:
    uri = _env("DATABASE_URL") or _env("SUPABASE_DB_URL") or _env("MONGODB_URI")
    return {
        "mode": "cloud" if uri else "offline",
        "uri": uri,
        "database": (_env("MONGODB_DATABASE") or "stockadj"),
        "local_uri": _env("STK_LOCAL_DB_URI") or DEFAULT_LOCAL_URI,
        "sync": _env("STK_SYNC").lower() not in ("0", "false", "off", "no"),
        "sync_seconds": 5,
        "company": _env("STK_COMPANY"),
        "features": None,
        "setup_complete": False,
    }


def _read_file() -> dict[str, Any]:
    try:
        raw = json.loads(_file().read_text("utf-8"))
    except Exception:
        return {}
    return raw if isinstance(raw, dict) else {}


def _cloud_uri(values: dict[str, Any]) -> str:
    """The PostgreSQL master in cloud mode, or "" when there is none."""
    if values.get("mode") != "cloud":
        return ""
    uri = str(values.get("uri") or "").strip()
    if not uri or engine(uri) != "postgres":
        return ""
    if uri == str(values.get("local_uri") or "").strip():
        return ""
    return uri


def _db_read(values: dict[str, Any]) -> dict[str, Any]:
    """Read the saved settings from the cloud database. Never raises."""
    uri = _cloud_uri(values)
    if not uri:
        return {}
    now = time.monotonic()
    cached = _DB_CACHE.get(uri)
    if cached and now - cached[0] < DB_CACHE_TTL:
        return dict(cached[1])
    data: dict[str, Any] = {}
    try:
        import psycopg
        from psycopg.rows import dict_row

        with psycopg.connect(uri, connect_timeout=5, row_factory=dict_row) as conn:
            row = conn.execute(
                f"select data from {APP_TABLE} where key = %s", (APP_KEY,)
            ).fetchone()
        if row and isinstance(row.get("data"), dict):
            data = row["data"]
    except Exception:
        data = {}
    _DB_CACHE[uri] = (now, dict(data))
    return data


def _db_write(uri: str, data: dict[str, Any]) -> bool:
    """Write the settings to the cloud database. Never raises."""
    try:
        import psycopg
        from psycopg.types.json import Jsonb

        with psycopg.connect(uri, connect_timeout=5, autocommit=True) as conn:
            conn.execute(
                f"create table if not exists {APP_TABLE} ("
                "key text primary key, data jsonb not null, "
                "updated_at timestamptz not null default now())"
            )
            conn.execute(
                f"insert into {APP_TABLE} (key, data, updated_at) values (%s, %s, now()) "
                "on conflict (key) do update set data = excluded.data, updated_at = now()",
                (APP_KEY, Jsonb(data)),
            )
        return True
    except Exception:
        return False


def _merge(values: dict[str, Any], raw: dict[str, Any]) -> dict[str, Any]:
    """Apply saved keys over the defaults."""
    mode = raw.get("mode")
    if isinstance(mode, str) and mode in MODES:
        values["mode"] = mode
    uri = raw.get("uri")
    if isinstance(uri, str):
        values["uri"] = uri.strip()
    name = raw.get("database")
    if isinstance(name, str) and name.strip():
        values["database"] = name.strip()
    local_uri = raw.get("local_uri", values["local_uri"])
    if isinstance(local_uri, str):
        values["local_uri"] = local_uri.strip()
    sync = raw.get("sync", values["sync"])
    if isinstance(sync, bool):
        values["sync"] = sync
    seconds = raw.get("sync_seconds", values["sync_seconds"])
    if isinstance(seconds, (int, float)) and seconds >= 2:
        values["sync_seconds"] = int(seconds)
    company = raw.get("company")
    if isinstance(company, str):
        values["company"] = company.strip()
    features = raw.get("features")
    if isinstance(features, list):
        values["features"] = [item for item in features if isinstance(item, str)]
    values["setup_complete"] = bool(raw.get("setup_complete", False))
    return values


def load() -> dict[str, Any]:
    values = defaults()
    raw = _read_file()
    if not raw:
        raw = _db_read(values)
    if _OVERLAY:
        raw = {**raw, **_OVERLAY}
    if not raw:
        return values
    return _merge(values, raw)


def save(values: dict[str, Any]) -> None:
    """Merge the given keys over the saved settings and write them.

    On a PC the settings go to the JSON file. When the file system is read-only
    (cloud hosting), they go to the database instead, so they survive a restart.
    """
    merged = load()
    for key in SAVED_KEYS:
        if key in values:
            merged[key] = values[key]
    if merged["mode"] == "offline":
        merged["uri"] = ""
    path = _file()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(merged, indent=2), "utf-8")
        return
    except Exception:
        pass
    saved = {key: merged.get(key) for key in SAVED_KEYS}
    _OVERLAY.clear()
    _OVERLAY.update(saved)
    uri = _cloud_uri(merged)
    if uri:
        plain = dict(saved)
        _DB_CACHE[uri] = (time.monotonic(), plain)
        _db_write(uri, plain)
