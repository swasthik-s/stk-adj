"""
db_config.py — where the app keeps its database connection settings.

The Database page writes a small JSON file on this PC, so the choice survives
restarts and does not depend on environment variables. DATABASE_URL,
SUPABASE_DB_URL, MONGODB_URI and MONGODB_DATABASE still work as the first-run
defaults.

    mode      offline | cloud
    uri       connection string: postgresql:// (Supabase) or mongodb+srv://
    database  database name inside a MongoDB cluster
"""

from __future__ import annotations

import json
import os
from pathlib import Path

CONFIG_PATH = Path(
    os.getenv("STK_DB_CONFIG")
    or (Path.home() / ".stk-adj" / "database.json")
)

MODES = ("offline", "cloud")
POSTGRES_PREFIXES = ("postgres://", "postgresql://")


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


def defaults() -> dict[str, str]:
    uri = _env("DATABASE_URL") or _env("SUPABASE_DB_URL") or _env("MONGODB_URI")
    return {
        "mode": "cloud" if uri else "offline",
        "uri": uri,
        "database": (_env("MONGODB_DATABASE") or "stockadj"),
    }


def load() -> dict[str, str]:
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
    return values


def save(values: dict[str, str]) -> None:
    path = _file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(values, indent=2), "utf-8")
