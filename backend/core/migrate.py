"""
migrate.py — apply the STOX migrations to Supabase.

Each file in backend/migrations is applied once and recorded in
stox_migrations, so running this again changes nothing. Existing tables and
rows are never dropped or rewritten; every statement is `create ... if not
exists` or `add column if not exists`.

    python -m backend.core.migrate
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import psycopg

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"

RECORD = """
create table if not exists stox_migrations (
  version text primary key,
  checksum text not null,
  applied_at timestamptz not null default now()
);
"""


def apply(uri: str, timeout: int = 20) -> dict[str, Any]:
    applied: list[str] = []
    skipped: list[str] = []
    if not MIGRATIONS.is_dir():
        return {"ok": False, "detail": "The migrations folder is missing.", "applied": []}
    files = sorted(MIGRATIONS.glob("*.sql"))
    with psycopg.connect(uri, connect_timeout=timeout) as conn:
        conn.execute(RECORD)
        conn.commit()
        with conn.cursor() as cur:
            cur.execute("select version, checksum from stox_migrations")
            done = {row[0]: row[1] for row in cur.fetchall()}
        for path in files:
            version = path.stem
            sql = path.read_text("utf-8")
            checksum = hashlib.sha256(sql.encode("utf-8")).hexdigest()[:16]
            if done.get(version) == checksum:
                skipped.append(version)
                continue
            # No parameters, so psycopg sends the whole file in one simple query.
            conn.execute(sql)
            conn.execute(
                "insert into stox_migrations (version, checksum) values (%s, %s) "
                "on conflict (version) do update set checksum = excluded.checksum, "
                "applied_at = now()",
                (version, checksum),
            )
            conn.commit()
            applied.append(version)
    return {
        "ok": True,
        "applied": applied,
        "skipped": skipped,
        "detail": (f"Applied {len(applied)} migration(s)." if applied
                   else "The database is already up to date."),
    }


def apply_all(config: dict[str, Any]) -> dict[str, Any]:
    """Apply the migrations to the local database and to Supabase.

    The local database gets every table first (the app works offline), then
    the master (Supabase) gets every table when it is reachable.
    """
    from . import db_config

    targets: list[tuple[str, str]] = [("local", str(config.get("local_uri") or ""))]
    if config.get("mode") == "cloud" and config.get("uri"):
        targets.append(("cloud", str(config["uri"])))
    out: dict[str, Any] = {"ok": True, "targets": {}}
    for name, uri in targets:
        if not uri or db_config.engine(uri) != "postgres":
            out["targets"][name] = {
                "ok": False,
                "detail": "No PostgreSQL connection string is set.",
                "applied": [],
                "skipped": [],
            }
            out["ok"] = False
            continue
        try:
            result = apply(uri)
        except Exception as exc:
            result = {
                "ok": False,
                "detail": f"{type(exc).__name__}: {exc}",
                "applied": [],
                "skipped": [],
            }
        out["targets"][name] = result
        if not result.get("ok"):
            out["ok"] = False
    return out


def main() -> int:
    """Apply the migrations to the local database and to Supabase."""
    from . import db_config

    config = db_config.load()
    results = apply_all(config)
    code = 0 if results.get("ok") else 1
    for name, result in results["targets"].items():
        print(f"[{name}] {result['detail']}")
        for version in result.get("applied", []):
            print("  applied", version)
        for version in result.get("skipped", []):
            print("  skipped", version)
        if not result.get("ok"):
            code = 1
    return code


if __name__ == "__main__":
    raise SystemExit(main())
