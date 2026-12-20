"""
sync_worker.py — keep the local PostgreSQL in step with Supabase.

Local PostgreSQL is the quick working copy. Supabase is the master.

How it works
------------
1. Every table in the local database gets a small trigger (stox_sync_trg).
   Each insert, update or delete writes one row to `stox_sync_changes` with
   the table name, the primary key, the operation and the full new row.
   The write to the app table still succeeds when Supabase is down; the
   change waits in the queue.
2. A background worker runs every few seconds. It applies every missing
   migration to Supabase (so every table is built there), then sends the
   queued changes to Supabase in order, as an upsert on the primary key.
   A change that fails is tried again on the next cycle, up to 5 times.
3. The worker also pulls the tables that Supabase owns (products, outlets,
   product identifiers, stock facts) and the shared item tables (`items`,
   `item_master`) into the local database, so the app reads them fast.
   Pulled rows do not fire the triggers (setting stox.sync_apply = on), so
   they never go back to Supabase.
4. If a row has a pending local change, a pulled copy does not overwrite it:
   the local change is sent to Supabase first.

Only one worker runs at a time (a PostgreSQL advisory lock guards the cycle).
"""

from __future__ import annotations

import json
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import db_config, migrate

MAX_ATTEMPTS = 5
ADVISORY_KEY = 778812
PULL_CAP = 1500
PUSH_CAP = 500

# Tables that Supabase owns (written by the iTrade ingestion). Local copies
# are read-only for the app and are refreshed from Supabase.
PULL_CLOUD_ONLY = (
    "outlets",
    "products",
    "product_identifiers",
    "stox_ingest_runs",
    "stox_movements",
    "stox_stock_snapshots",
    "stox_branch_prices",
)
# Shared tables with an updated_at column. Local changes win while pending.
PULL_SHARED = ("items", "item_master")
PULL_TABLES = PULL_CLOUD_ONLY + PULL_SHARED

# A bulk import writes too many rows for the change queue. It queues one
# `reload` change under this name and push() sends the whole table.
RELOAD = {"master": ("items", "item_master")}
RELOAD_BATCH = 1000

SYNC_SCHEMA = """
create table if not exists stox_sync_changes (
  id bigserial primary key,
  table_name text not null,
  pk jsonb not null,
  op text not null,
  row_data jsonb,
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  failed_at timestamptz
);
create index if not exists stox_sync_changes_open
  on stox_sync_changes (id) where failed_at is null;

create table if not exists stox_sync_tables (
  table_name text primary key,
  pk_cols text[] not null,
  installed_at timestamptz not null default now()
);

create table if not exists stox_sync_pull (
  table_name text primary key,
  cursor jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists stox_sync_meta (
  key text primary key,
  value jsonb,
  updated_at timestamptz not null default now()
);
"""

TRIGGER_FUNCTION = r"""
create or replace function stox_sync_capture() returns trigger
language plpgsql as $$
declare
  pk_cols text[];
  col text;
  pk jsonb := '{}'::jsonb;
  rowj jsonb;
  kind text;
begin
  if coalesce(current_setting('stox.sync_apply', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  pk_cols := string_to_array(tg_argv[0], ',');
  if tg_op = 'DELETE' then
    rowj := to_jsonb(old);
    kind := 'delete';
  else
    rowj := to_jsonb(new);
    kind := lower(tg_op);
  end if;
  foreach col in array pk_cols loop
    pk := pk || jsonb_build_object(col, rowj -> col);
  end loop;
  insert into stox_sync_changes (table_name, pk, op, row_data)
  values (tg_table_name, pk, kind,
          case when kind = 'delete' then null else rowj end);
  if tg_op = 'DELETE' then return old; else return new; end if;
end $$;
"""


def _q(name: str) -> str:
    """Quote an identifier. % is doubled for psycopg parameter queries
    (column names such as "Margin%"); table names never contain %."""
    return '"' + name.replace('"', '""').replace("%", "%%") + '"'


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _connect(uri: str, timeout: int = 5, autocommit: bool = True):
    return psycopg.connect(
        uri, connect_timeout=timeout, autocommit=autocommit, row_factory=dict_row
    )


def expected_tables() -> list[str]:
    """Table names created by the migration files."""
    names: list[str] = []
    folder = migrate.MIGRATIONS
    if not folder.is_dir():
        return names
    for path in sorted(folder.glob("*.sql")):
        for match in re.finditer(
            r"create table if not exists\s+\"?([a-zA-Z_][a-zA-Z0-9_]*)\"?",
            path.read_text("utf-8"),
            flags=re.IGNORECASE,
        ):
            name = match.group(1)
            if name not in names:
                names.append(name)
    if "stox_migrations" not in names:
        names.append("stox_migrations")
    return names


# ---------- local helpers ----------

def _meta(conn, key: str, default: Any = None) -> Any:
    row = conn.execute("select value from stox_sync_meta where key = %s", (key,)).fetchone()
    return default if row is None else row["value"]


def _meta_set(conn, key: str, value: Any) -> None:
    conn.execute(
        "insert into stox_sync_meta (key, value, updated_at) values (%s, %s, now()) "
        "on conflict (key) do update set value = excluded.value, updated_at = now()",
        (key, Jsonb(value)),
    )


def _pk_map(conn) -> dict[str, list[str]]:
    rows = conn.execute(
        """
        select c.relname as table_name,
               array_agg(a.attname order by k.ord) as pk_cols
        from pg_index i
        join pg_class c on c.oid = i.indrelid
        join pg_namespace n on n.oid = c.relnamespace
        cross join lateral unnest(i.indkey::smallint[]) with ordinality as k(attnum, ord)
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where i.indisprimary and n.nspname = 'public' and c.relkind = 'r'
        group by c.relname
        """
    ).fetchall()
    result: dict[str, list[str]] = {}
    for row in rows:
        table = row["table_name"]
        if table.startswith("stox_sync") or table == "stox_migrations":
            continue
        result[table] = list(row["pk_cols"])
    return result


def install_local(local) -> int:
    """Create the sync tables, the trigger function and one trigger per table."""
    local.execute(SYNC_SCHEMA)
    pks = _pk_map(local)
    local.execute(TRIGGER_FUNCTION)
    if pks:
        local.execute(
            "delete from stox_sync_tables where not (table_name = any(%s))",
            (list(pks),),
        )
    else:
        local.execute("delete from stox_sync_tables")
    for table, cols in pks.items():
        local.execute(
            "insert into stox_sync_tables (table_name, pk_cols) values (%s, %s) "
            "on conflict (table_name) do update set pk_cols = excluded.pk_cols, "
            "installed_at = now()",
            (table, cols),
        )
        local.execute(f"drop trigger if exists stox_sync_trg on {_q(table)}")
        pk_args = ",".join(cols).replace("'", "''")
        local.execute(
            f"create trigger stox_sync_trg after insert or update or delete on {_q(table)} "
            f"for each row execute function stox_sync_capture('{pk_args}')"
        )
    return len(pks)


def _schema_signature(local) -> str:
    tables = local.execute(
        "select count(*) as n from information_schema.tables "
        "where table_schema = 'public' and table_type = 'BASE TABLE'"
    ).fetchone()["n"]
    applied = local.execute(
        "select count(*) as n, coalesce(max(applied_at)::text, '') as last "
        "from stox_migrations"
    ).fetchone()
    return f"{tables}|{applied['n']}|{applied['last']}"


def _maybe_install(local) -> None:
    if not local.execute("select to_regclass('public.stox_migrations') as t").fetchone()["t"]:
        return
    signature = _schema_signature(local)
    if _meta(local, "schema_sig") == signature and _meta(local, "installed") is True:
        return
    install_local(local)
    _meta_set(local, "schema_sig", signature)
    _meta_set(local, "installed", True)
    _meta_set(local, "expected_tables", len(expected_tables()))


def _local_columns(local_or_cloud, table: str) -> list[str]:
    rows = local_or_cloud.execute(
        "select column_name from information_schema.columns "
        "where table_schema = 'public' and table_name = %s order by ordinal_position",
        (table,),
    ).fetchall()
    return [r["column_name"] for r in rows]


def _column_types(conn, table: str) -> dict[str, str]:
    rows = conn.execute(
        "select column_name, data_type from information_schema.columns "
        "where table_schema = 'public' and table_name = %s",
        (table,),
    ).fetchall()
    return {r["column_name"]: r["data_type"] for r in rows}


def _pk_cols(conn, table: str) -> list[str]:
    rows = conn.execute(
        """
        select a.attname as col
        from pg_index i
        join pg_class c on c.oid = i.indrelid
        join pg_namespace n on n.oid = c.relnamespace
        cross join lateral unnest(i.indkey::smallint[]) with ordinality as k(attnum, ord)
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where i.indisprimary and n.nspname = 'public' and c.relname = %s
        order by k.ord
        """,
        (table,),
    ).fetchall()
    return [r["col"] for r in rows]


# ---------- push: local -> Supabase ----------

def _advance_sequences(cloud, tables: set[str]) -> None:
    """After rows with explicit ids reach Supabase, move its serial counters."""
    for table in tables:
        try:
            cols = cloud.execute(
                "select column_name, data_type, column_default, is_identity "
                "from information_schema.columns where table_schema = 'public' "
                "and table_name = %s",
                (table,),
            ).fetchall()
            for col in cols:
                auto = col["is_identity"] == "YES" or str(col["column_default"] or "").startswith("nextval(")
                if col["data_type"] not in ("bigint", "integer", "smallint") or not auto:
                    continue
                name = col["column_name"]
                seq = cloud.execute(
                    "select pg_get_serial_sequence(%s, %s) as s",
                    (f"public.{_q(table)}", name),
                ).fetchone()["s"]
                if seq:
                    cloud.execute(
                        f"select setval(%s, coalesce((select max({_q(name)}) from {_q(table)}), 0) + 1, false)",
                        (seq,),
                    )
        except Exception:
            continue


def _reload_tables(local, cloud, tables: tuple[str, ...]) -> int:
    """Send every local row of these tables to Supabase, in batches.

    Cloud rows whose key is no longer local are removed, so Supabase mirrors
    the local table after a whole-sheet import."""
    total = 0
    for table in tables:
        cloud_cols = set(_local_columns(cloud, table))
        cols = [c for c in _local_columns(local, table) if c in cloud_cols]
        pk = _pk_cols(local, table)
        if not cols or not pk or not _pk_cols(cloud, table) or pk[0] not in cols:
            raise RuntimeError(f'Table "{table}" does not match in Supabase.')
        key = pk[0]
        col_sql = ", ".join(_q(c) for c in cols)
        rest = [c for c in cols if c != key]
        action = (
            "do update set " + ", ".join(f"{_q(c)} = excluded.{_q(c)}" for c in rest)
            if rest else "do nothing"
        )
        sql = (
            f"insert into {_q(table)} ({col_sql}) "
            f"select {col_sql} from jsonb_populate_recordset(null::{_q(table)}, %s::jsonb) as x "
            f"on conflict ({_q(key)}) {action}"
        )
        keys: list[str] = []
        last: str | None = None
        with local.cursor() as cur:
            while True:
                if last is None:
                    rows = cur.execute(
                        f"select to_jsonb(t) as j from {_q(table)} t "
                        f"order by t.{_q(key)} limit %s", (RELOAD_BATCH,)
                    ).fetchall()
                else:
                    rows = cur.execute(
                        f"select to_jsonb(t) as j from {_q(table)} t "
                        f"where t.{_q(key)}::text > %s order by t.{_q(key)} limit %s",
                        (last, RELOAD_BATCH),
                    ).fetchall()
                if not rows:
                    break
                chunk = [r["j"] for r in rows]
                cloud.execute(sql, (Jsonb(chunk),))
                total += len(chunk)
                keys.extend(str(r["j"].get(key)) for r in rows)
                last = str(rows[-1]["j"].get(key))
                if len(rows) < RELOAD_BATCH:
                    break
        with cloud.transaction():
            cloud.execute(
                "create temp table stox_reload_keys (k text primary key) on commit drop"
            )
            with cloud.cursor() as cur:
                with cur.copy("copy stox_reload_keys (k) from stdin") as copy:
                    for value in keys:
                        copy.write_row((value,))
                cur.execute(
                    f"delete from {_q(table)} c where not exists "
                    f"(select 1 from stox_reload_keys k where k.k = c.{_q(key)}::text)"
                )
    return total


def push(local, cloud, limit: int = PUSH_CAP) -> tuple[int, str]:
    """Send queued local changes to Supabase, oldest first."""
    local_pk = {
        r["table_name"]: list(r["pk_cols"])
        for r in local.execute("select table_name, pk_cols from stox_sync_tables").fetchall()
    }
    cols_cache: dict[str, set[str]] = {}
    changes = local.execute(
        "select id, table_name, pk, op, row_data, attempts from stox_sync_changes "
        "where failed_at is null order by id limit %s",
        (limit,),
    ).fetchall()
    pushed = 0
    error = ""
    touched: set[str] = set()
    for change in changes:
        table = change["table_name"]
        op = change["op"]
        pk = change["pk"] or {}
        try:
            if op == "reload" and table in RELOAD:
                _reload_tables(local, cloud, RELOAD[table])
                local.execute("delete from stox_sync_changes where id = %s", (change["id"],))
                pushed += 1
                touched.update(RELOAD[table])
                continue
            if table not in cols_cache:
                cols_cache[table] = set(_local_columns(cloud, table))
            cloud_cols = cols_cache[table]
            if not cloud_cols:
                raise RuntimeError(f'Table "{table}" is not in Supabase.')
            pk_cols = local_pk.get(table) or list(pk.keys())
            if op == "delete":
                if not pk:
                    raise RuntimeError("Delete change has no primary key.")
                where = " and ".join(f"{_q(c)}::text = %s" for c in pk)
                cloud.execute(
                    f"delete from {_q(table)} where {where}",
                    [str(pk[c]) for c in pk],
                )
            else:
                raw = change["row_data"] or {}
                row = {key: value for key, value in raw.items() if key in cloud_cols}
                if not row:
                    raise RuntimeError("Change has no row data.")
                pk_cols = [c for c in pk_cols if c in row]
                if not pk_cols:
                    raise RuntimeError("Primary key column is missing in the row.")
                cols_sql = ", ".join(_q(c) for c in row)
                pk_sql = ", ".join(_q(c) for c in pk_cols)
                rest = [c for c in row if c not in pk_cols]
                action = (
                    "do update set " + ", ".join(f"{_q(c)} = excluded.{_q(c)}" for c in rest)
                    if rest
                    else "do nothing"
                )
                cloud.execute(
                    f"insert into {_q(table)} ({cols_sql}) "
                    f"select {cols_sql} from jsonb_populate_record(null::{_q(table)}, %s::jsonb) as x "
                    f"on conflict ({pk_sql}) {action}",
                    (Jsonb(row),),
                )
            local.execute("delete from stox_sync_changes where id = %s", (change["id"],))
            pushed += 1
            touched.add(table)
        except Exception as exc:
            attempts = int(change["attempts"] or 0) + 1
            message = f"{table}: {type(exc).__name__}: {exc}"[:400]
            if attempts >= MAX_ATTEMPTS:
                local.execute(
                    "update stox_sync_changes set attempts = %s, last_error = %s, failed_at = now() "
                    "where id = %s",
                    (attempts, message, change["id"]),
                )
                continue
            local.execute(
                "update stox_sync_changes set attempts = %s, last_error = %s where id = %s",
                (attempts, message, change["id"]),
            )
            error = message
            break
    if touched:
        _advance_sequences(cloud, touched)
    return pushed, error


# ---------- pull: Supabase -> local ----------

def _at_or_before(
    data: dict[str, Any], since: str, boundary: list[Any] | None, pk_cols: list[str]
) -> bool:
    """True when a shared-table row is at or before the pull cursor."""
    ts = str(data.get("updated_at") or "")
    if ts < since:
        return True
    if ts > since:
        return False
    if boundary is None:
        return False
    return [str(data.get(c)) for c in pk_cols] <= [str(v) for v in boundary]


def _pull_table(local, cloud, table: str, cap: int = PULL_CAP) -> tuple[int, dict[str, Any] | None]:
    cloud_types = _column_types(cloud, table)
    local_cols = _local_columns(local, table)
    if not cloud_types or not local_cols:
        return 0, None
    common = [c for c in local_cols if c in cloud_types]
    cloud_pk = _pk_cols(cloud, table)
    local_pk = _pk_cols(local, table)
    if not common or not cloud_pk or not local_pk:
        return 0, None
    if table in RELOAD.get("master", ()):
        busy = local.execute(
            "select 1 from stox_sync_changes where table_name = 'master' "
            "and op = 'reload' and failed_at is null limit 1"
        ).fetchone()
        if busy:
            # The local sheet import is not in Supabase yet. Do not pull old rows.
            return 0, None
    local_pk = [c for c in local_pk if c in common]
    if not local_pk:
        return 0, None

    state = local.execute(
        "select cursor from stox_sync_pull where table_name = %s", (table,)
    ).fetchone()
    cursor: dict[str, Any] = dict(state["cursor"]) if state and state["cursor"] else {}
    # Tables with updated_at (item tables, products) are followed by time, so
    # later inserts and later edits both come across. Append-only tables are
    # followed by their id.
    shared = "updated_at" in common

    if shared:
        since = str(cursor.get("ts") or "1970-01-01T00:00:00+00:00")
        order = 'x."updated_at", ' + ", ".join(f"x.{_q(c)}::text" for c in cloud_pk)
        rows = cloud.execute(
            f"select to_jsonb(x) as j from {_q(table)} x "
            f"where x.updated_at >= %s::timestamptz order by {order} limit %s",
            (since, cap),
        ).fetchall()
        boundary = cursor.get("key") if isinstance(cursor.get("key"), list) else None
        rows = [
            r for r in rows
            if not _at_or_before(r["j"], since, boundary, cloud_pk)
        ]
    elif len(cloud_pk) == 1 and cloud_types.get(cloud_pk[0]) in ("bigint", "integer", "smallint"):
        pk = cloud_pk[0]
        last = int(cursor.get("id") or 0)
        rows = cloud.execute(
            f"select to_jsonb(x) as j from {_q(table)} x "
            f"where x.{_q(pk)} > %s order by x.{_q(pk)} limit %s",
            (last, cap),
        ).fetchall()
    else:
        keys = [f"x.{_q(c)}::text" for c in cloud_pk]
        last_key = cursor.get("key")
        if isinstance(last_key, list) and len(last_key) == len(cloud_pk):
            marks = ", ".join(["%s"] * len(cloud_pk))
            rows = cloud.execute(
                f"select to_jsonb(x) as j from {_q(table)} x "
                f"where ({', '.join(keys)}) > ({marks}) "
                f"order by {', '.join(keys)} limit %s",
                (*[str(v) for v in last_key], cap),
            ).fetchall()
        else:
            rows = cloud.execute(
                f"select to_jsonb(x) as j from {_q(table)} x "
                f"order by {', '.join(keys)} limit %s",
                (cap,),
            ).fetchall()
    if not rows:
        return 0, None

    pending = {
        json.dumps(r["pk"], sort_keys=True)
        for r in local.execute(
            "select pk from stox_sync_changes where table_name = %s and failed_at is null",
            (table,),
        ).fetchall()
    }
    cols_sql = ", ".join(_q(c) for c in common)
    pk_sql = ", ".join(_q(c) for c in local_pk)
    rest = [c for c in common if c not in local_pk]
    action = (
        "do update set " + ", ".join(f"{_q(c)} = excluded.{_q(c)}" for c in rest)
        if rest
        else "do nothing"
    )
    sql = (
        f"insert into {_q(table)} ({cols_sql}) "
        f"select {cols_sql} from jsonb_populate_record(null::{_q(table)}, %s::jsonb) as x "
        f"on conflict ({pk_sql}) {action}"
    )
    applied = 0
    last: dict[str, Any] | None = None
    with local.transaction():
        local.execute("select set_config('stox.sync_apply', 'on', true)")
        for row in rows:
            data = row["j"]
            key = json.dumps({c: data.get(c) for c in local_pk}, sort_keys=True)
            if key in pending:
                continue
            subset = {c: data.get(c) for c in common}
            local.execute(sql, (Jsonb(subset),))
            applied += 1
            last = data
    if shared:
        newest = max(
            rows,
            key=lambda r: (
                str(r["j"].get("updated_at") or ""),
                [str(r["j"].get(c)) for c in cloud_pk],
            ),
        )["j"]
        return applied, {
            "ts": str(newest.get("updated_at") or since),
            "key": [str(newest.get(c)) for c in cloud_pk],
        }
    if len(cloud_pk) == 1 and cloud_types.get(cloud_pk[0]) in ("bigint", "integer", "smallint"):
        newest_id = max(int(r["j"].get(cloud_pk[0]) or 0) for r in rows)
        return applied, {"id": newest_id}
    final = rows[-1]["j"]
    return applied, {"key": [str(final.get(c)) for c in cloud_pk]}


def pull(local, cloud, cap: int = PULL_CAP) -> tuple[int, str]:
    pulled = 0
    error = ""
    for table in PULL_TABLES:
        try:
            count, cursor = _pull_table(local, cloud, table, cap)
            if cursor is not None:
                local.execute(
                    "insert into stox_sync_pull (table_name, cursor, updated_at) values (%s, %s, now()) "
                    "on conflict (table_name) do update set cursor = excluded.cursor, updated_at = now()",
                    (table, Jsonb(cursor)),
                )
            pulled += count
        except Exception as exc:
            error = f"{table}: {type(exc).__name__}: {exc}"[:400]
            break
    return pulled, error


# ---------- one sync cycle ----------

def sync_once() -> dict[str, Any]:
    config = db_config.load()
    local_uri = str(config.get("local_uri") or "")
    if not local_uri or db_config.engine(local_uri) != "postgres":
        return {"ok": False, "detail": "No local PostgreSQL is set."}
    try:
        local = _connect(local_uri, timeout=3)
    except Exception as exc:
        return {"ok": False, "detail": f"Local PostgreSQL is not reachable: {exc}"}
    with local:
        locked = local.execute(
            "select pg_try_advisory_lock(%s) as ok", (ADVISORY_KEY,)
        ).fetchone()["ok"]
        if not locked:
            return {"ok": False, "detail": "Sync is already running."}
        try:
            local.execute(SYNC_SCHEMA)
            _maybe_install(local)

            cloud_uri = str(config.get("uri") or "")
            problem = ""
            if config["mode"] != "cloud" or not cloud_uri:
                problem = "No database connection string is set."
            elif db_config.engine(cloud_uri) != "postgres":
                problem = "The master database is not PostgreSQL (Supabase)."
            elif cloud_uri == local_uri:
                problem = "The master connection string points at the local database."
            elif not config.get("sync", True):
                problem = "Background sync is off."
            if problem:
                _meta_set(local, "cloud_state", "disabled")
                _meta_set(local, "cloud_detail", problem + " Changes wait on this PC.")
                return {"ok": False, "detail": problem}

            # Build every table in Supabase (each migration is applied once).
            try:
                built = migrate.apply(cloud_uri, timeout=8)
                # A new migration can fix rows that failed before (for example
                # a new column default). Try those rows again.
                if built.get("applied"):
                    local.execute(
                        "update stox_sync_changes set failed_at = null, attempts = 0, last_error = null "
                        "where failed_at is not null"
                    )
                    local.commit()
            except Exception as exc:
                message = f"Cannot reach Supabase: {type(exc).__name__}: {exc}"[:400]
                _meta_set(local, "cloud_state", "unavailable")
                _meta_set(local, "cloud_detail", message)
                _meta_set(local, "last_error", message)
                return {"ok": False, "detail": message}

            try:
                with _connect(cloud_uri, timeout=5) as cloud:
                    cloud_tables = cloud.execute(
                        "select count(*) as n from information_schema.tables "
                        "where table_schema = 'public' and table_type = 'BASE TABLE'"
                    ).fetchone()["n"]
                    pushed, push_error = push(local, cloud)
                    pulled, pull_error = pull(local, cloud)
            except Exception as exc:
                message = f"Cannot reach Supabase: {type(exc).__name__}: {exc}"[:400]
                _meta_set(local, "cloud_state", "unavailable")
                _meta_set(local, "cloud_detail", message)
                _meta_set(local, "last_error", message)
                return {"ok": False, "detail": message}

            now = _now()
            error = push_error or pull_error
            _meta_set(local, "cloud_state", "connected")
            _meta_set(local, "cloud_detail", f"Supabase connected. {cloud_tables} tables present.")
            _meta_set(local, "cloud_tables", int(cloud_tables))
            _meta_set(local, "last_sync", now)
            if pushed:
                _meta_set(local, "last_push", now)
            if pulled:
                _meta_set(local, "last_pull", now)
            _meta_set(local, "last_error", error)
            detail = (
                f"Synced. Sent {pushed} change(s), received {pulled} row(s)."
                if not error
                else f"Sync stopped: {error}"
            )
            return {"ok": not error, "detail": detail, "pushed": pushed,
                    "pulled": pulled, "cloud_tables": int(cloud_tables)}
        finally:
            try:
                local.execute("select pg_advisory_unlock(%s)", (ADVISORY_KEY,))
            except Exception:
                pass


def status(timeout: int = 2) -> dict[str, Any]:
    """Sync state for the Database page. Reads the local database only."""
    config = db_config.load()
    out: dict[str, Any] = {
        "enabled": bool(config.get("sync", True)),
        "local_uri_set": bool(config.get("local_uri")),
        "cloud": "not_set",
        "cloud_detail": "",
        "pending": 0,
        "failed": 0,
        "tables": len(expected_tables()),
        "local_tables": None,
        "cloud_tables": None,
        "last_sync": None,
        "last_push": None,
        "last_pull": None,
        "last_error": "",
    }
    local_uri = str(config.get("local_uri") or "")
    if not local_uri or db_config.engine(local_uri) != "postgres":
        out["cloud"] = "not_set"
        return out
    try:
        with _connect(local_uri, timeout=timeout) as conn:
            counts = conn.execute(
                "select count(*) filter (where failed_at is null) as pending, "
                "count(*) filter (where failed_at is not null) as failed "
                "from stox_sync_changes"
            ).fetchone()
            out["pending"] = int(counts["pending"] or 0)
            out["failed"] = int(counts["failed"] or 0)
            tables = conn.execute(
                "select count(*) as n from information_schema.tables "
                "where table_schema = 'public' and table_type = 'BASE TABLE' "
                "and table_name not like 'stox_sync%%'"
            ).fetchone()["n"]
            out["local_tables"] = int(tables)
            meta = {
                r["key"]: r["value"]
                for r in conn.execute("select key, value from stox_sync_meta").fetchall()
            }
            out["cloud"] = meta.get("cloud_state") or "pending"
            out["cloud_detail"] = meta.get("cloud_detail") or ""
            out["last_sync"] = meta.get("last_sync")
            out["last_push"] = meta.get("last_push")
            out["last_pull"] = meta.get("last_pull")
            out["last_error"] = meta.get("last_error") or ""
            if meta.get("cloud_tables") is not None:
                out["cloud_tables"] = int(meta["cloud_tables"])
    except Exception as exc:
        out["cloud"] = "unavailable"
        out["cloud_detail"] = f"The local database is not reachable: {exc}"[:200]
    return out


# ---------- background worker ----------

class SyncWorker:
    def __init__(self) -> None:
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._lock = threading.Lock()

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="stk-sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()

    def wake(self) -> None:
        self._wake.set()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.run_once()
            except Exception:
                pass
            seconds = db_config.load().get("sync_seconds") or 5
            try:
                seconds = max(2, int(seconds))
            except (TypeError, ValueError):
                seconds = 5
            self._wake.wait(seconds)
            self._wake.clear()

    def run_once(self) -> dict[str, Any]:
        """One sync cycle. A manual call waits for a running cycle to finish."""
        with self._lock:
            return sync_once()


worker = SyncWorker()


def ensure_local(timeout: int = 3) -> bool:
    """Create the queue tables and the change triggers in the local database."""
    config = db_config.load()
    local_uri = str(config.get("local_uri") or "")
    if not local_uri or db_config.engine(local_uri) != "postgres":
        return False
    try:
        with _connect(local_uri, timeout=timeout) as local:
            local.execute(SYNC_SCHEMA)
            _maybe_install(local)
        return True
    except Exception:
        return False


def start() -> None:
    worker.start()


def run_once() -> dict[str, Any]:
    return worker.run_once()


def wake() -> None:
    worker.wake()
