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
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

CONFIG_PATH = Path(
    os.getenv("STK_DB_CONFIG")
    or (Path.home() / ".stk-adj" / "database.json")
)

MODES = ("offline", "cloud")
POSTGRES_PREFIXES = ("postgres://", "postgresql://")
DEFAULT_LOCAL_URI = "postgresql://postgres@127.0.0.1:5433/stkadj"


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


def load() -> dict[str, Any]:
    values = defaults()
    try:
        raw = json.loads(_file().read_text("utf-8"))
    except Exception:
        return values
    if not isinstance(raw, dict):
        return values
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


def save(values: dict[str, Any]) -> None:
    """Merge the given keys over the saved file and write it."""
    merged = load()
    for key in ("mode", "uri", "database", "local_uri", "sync", "sync_seconds",
                "company", "features", "setup_complete"):
        if key in values:
            merged[key] = values[key]
    if merged["mode"] == "offline":
        merged["uri"] = ""
    path = _file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(merged, indent=2), "utf-8")
