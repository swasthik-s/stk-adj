"""
pg_store.py — keep the item master in PostgreSQL (Supabase).

This store is deliberately small. It holds one table, `items`, and each row is
one item as JSON. The app does not need a column for every field, so a change
to the Item type never needs a database migration.

Connection string (Supabase: Connect, then Session pooler):

    postgresql://postgres.<ref>:<password>@aws-1-<region>.pooler.supabase.com:5432/postgres

Keep it in DATABASE_URL (or SUPABASE_DB_URL) or write it on the Database page.
It stays on this PC.
"""

from __future__ import annotations

import json
from typing import Any

try:
    import psycopg
    from psycopg.types.json import Jsonb
except ImportError:  # the dependency is listed in requirements.txt
    psycopg = None
    Jsonb = None  # type: ignore[assignment]

from . import item_master

SCHEMA = """
create table if not exists items (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists items_updated_at on items (updated_at desc);
"""


class PgStore:
    """One table of items, one connection per call."""

    def __init__(self, uri: str, timeout: int = 10):
        if psycopg is None or Jsonb is None:
            raise RuntimeError(
                "psycopg is not installed. Run: pip install 'psycopg[binary]'"
            )
        self.uri = uri
        self.timeout = timeout

    # ---------- connection ----------
    def _connect(self):
        return psycopg.connect(self.uri, connect_timeout=self.timeout)

    def ensure_indexes(self) -> None:
        """Create the tables when they are missing. Safe to call every time."""
        with self._connect() as conn:
            conn.execute(SCHEMA)
            conn.execute(item_master.schema())
            conn.commit()

    def check(self) -> tuple[bool, str]:
        try:
            self.ensure_indexes()
            with self._connect() as conn:
                with conn.cursor() as cur:
                    cur.execute("select count(*) from items")
                    count = cur.fetchone()[0]
        except Exception as exc:
            return False, (
                f"Cannot reach PostgreSQL: {type(exc).__name__}. "
                "Check the connection string, the password, and that the "
                "database accepts connections from this PC."
            )
        return True, f"Connected to Supabase Postgres — {count} items stored."

    # ---------- reads ----------
    def count_items(self) -> int:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("select count(*) from items")
                return int(cur.fetchone()[0])

    def load_items(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("select data from items order by updated_at desc, id")
                return [row[0] for row in cur.fetchall()]

    # ---------- writes ----------
    @staticmethod
    def _rows(items: list[Any]) -> list[tuple[str, Any]]:
        rows: list[tuple[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            item_id = str(item.get("id") or "").strip()
            if not item_id:
                continue
            rows.append((item_id, Jsonb(item)))
        return rows

    @staticmethod
    def _master_rows(items: list[Any]) -> list[tuple[Any, ...]]:
        rows: list[tuple[Any, ...]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            if not (str(item.get("itemNumber") or "").strip() or str(item.get("id") or "").strip()):
                continue
            rows.append(item_master.row_values(item))
        return rows

    def replace_items(self, items: list[Any]) -> int:
        """Write the full list, and remove rows that are no longer in it."""
        rows = self._rows(items)
        master = self._master_rows(items)
        with self._connect() as conn:
            with conn.cursor() as cur:
                if rows:
                    cur.executemany(
                        "insert into items (id, data, updated_at) "
                        "values (%s, %s, now()) "
                        "on conflict (id) do update "
                        "set data = excluded.data, updated_at = now()",
                        rows,
                    )
                    cur.execute(
                        "delete from items where not (id = any(%s))",
                        ([row[0] for row in rows],),
                    )
                else:
                    cur.execute("delete from items")
                if master:
                    cur.executemany(item_master.UPSERT_SQL, master)
                    cur.execute(
                        'delete from item_master where not ("Item Barcode" = any(%s))',
                        ([row[0] for row in master],),
                    )
                else:
                    cur.execute("delete from item_master")
            conn.commit()
        return len(rows)

    def upsert_items(self, items: list[Any]) -> int:
        rows = self._rows(items)
        master = self._master_rows(items)
        if not rows:
            return 0
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.executemany(
                    "insert into items (id, data, updated_at) "
                    "values (%s, %s, now()) "
                    "on conflict (id) do update "
                    "set data = excluded.data, updated_at = now()",
                    rows,
                )
                if master:
                    cur.executemany(item_master.UPSERT_SQL, master)
            conn.commit()
        return len(rows)

    def delete_item(self, item_id: str) -> bool:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("select data from items where id = %s", (item_id,))
                found = cur.fetchone()
                cur.execute("delete from items where id = %s", (item_id,))
                removed = cur.rowcount
                if found and isinstance(found[0], dict):
                    barcode = str(found[0].get("barcode") or "").strip()
                    if barcode:
                        cur.execute(
                            'delete from item_master where "Item Barcode" = %s', (barcode,))
                    else:
                        item_no = (
                            str(found[0].get("itemNumber") or "").strip()
                            or str(found[0].get("id") or item_id).strip()
                        )
                        cur.execute('delete from item_master where "Item No" = %s', (item_no,))
            conn.commit()
        return bool(removed)


def dumps(item: Any) -> str:
    """Only used by tests that inspect a row as text."""
    return json.dumps(item, ensure_ascii=False)
