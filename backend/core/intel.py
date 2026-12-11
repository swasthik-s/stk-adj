"""
intel.py — inventory intelligence over the Supabase data.

Everything here reads from real tables only. Nothing is mocked: an empty table
gives an empty answer plus the reason, and the screen shows a red warning.

Source data (written by the 2 AM ingestion agent):
    stox_movements          one row per iTrade transaction line, in base units
    stox_stock_snapshots    closing stock per branch per day
    stox_branch_prices      selling price and cost per branch
    stox_ingest_runs        what the agent did on its last run

Master data (already in Supabase):
    products, product_identifiers, outlets

STOX output (written here):
    stox_reconciliation_runs, stox_reconciliation_lines, stox_issues
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

import psycopg
from psycopg.rows import dict_row

# The only transaction types the reconciliation understands. Anything else is
# reported as an unrecognized type and left out of the expected closing stock.
STOCK_IN = {
    "GRN": "grn_qty",
    "SALES_RETURN": "sales_return_qty",
    "TRANSFER_IN": "transfer_in_qty",
    "ADJUSTMENT_POS": "adjustment_pos_qty",
}
STOCK_OUT = {
    "SALES": "sales_qty",
    "PURCHASE_RETURN": "purchase_return_qty",
    "TRANSFER_OUT": "transfer_out_qty",
    "DAMAGE": "damage_qty",
    "ADJUSTMENT_NEG": "adjustment_neg_qty",
}
VERIFIED_TYPES = list(STOCK_IN) + list(STOCK_OUT)

TABLES = (
    "stox_movements",
    "stox_stock_snapshots",
    "stox_branch_prices",
    "stox_ingest_runs",
    "stox_reconciliation_runs",
    "stox_reconciliation_lines",
    "stox_issues",
)


STATUS_SQL = """
select
  (select count(*) from stox_movements) as movements,
  (select count(*) from stox_stock_snapshots) as snapshots,
  (select count(*) from stox_branch_prices) as prices,
  (select count(*) from stox_issues) as issues,
  (select count(*) from stox_reconciliation_runs) as runs,
  (select max(snapshot_date) from stox_stock_snapshots) as snap_date,
  (select count(distinct branch_code) from stox_stock_snapshots) as snap_branches,
  (select min(txn_date) from stox_movements) as move_from,
  (select max(txn_date) from stox_movements) as move_to,
  (select to_jsonb(x) from (
     select status, started_at::text, finished_at::text, rows_read, rows_written, message
     from stox_ingest_runs order by started_at desc limit 1) x) as last_ingest,
  (select to_jsonb(y) from (
     select id::text, report_date::text, branch_code, status, line_count, variance_count,
            incomplete_count, variance_value, created_at::text
     from stox_reconciliation_runs order by created_at desc limit 1) y) as last_reconciliation
"""


def _num(value: Any) -> float:
    return float(value) if value is not None else 0.0


def _round(value: Any) -> float | None:
    return None if value is None else round(float(value), 4)


def _day(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    return str(value)[:10]


class Intel:
    """Read-only analytics plus the reconciliation writer."""

    def __init__(self, uri: str, timeout: int = 12):
        self.uri = uri
        self.timeout = timeout

    def _connect(self):
        return psycopg.connect(self.uri, connect_timeout=self.timeout, row_factory=dict_row)

    # ---------- schema ----------
    def present(self, conn=None) -> dict[str, bool]:
        """Which Stox tables exist. Pass a connection to save a round trip."""
        def query(connection) -> set[str]:
            with connection.cursor() as cur:
                cur.execute(
                    "select table_name from information_schema.tables "
                    "where table_schema = 'public' and table_name = any(%s)",
                    (list(TABLES),),
                )
                return {row["table_name"] for row in cur.fetchall()}

        if conn is not None:
            found = query(conn)
        else:
            with self._connect() as owned:
                found = query(owned)
        return {name: name in found for name in TABLES}

    def status(self) -> dict[str, Any]:
        """What the screens need before they ask for numbers.

        This is one query on purpose. The pooler adds a round trip to every
        statement, so a screen that waited on seven of them felt slow.
        """
        row: dict[str, Any] = {}
        present: dict[str, bool] = {name: False for name in TABLES}
        with self._connect() as conn:
            present = self.present(conn)
            missing = [name for name, exists in present.items() if not exists]
            if not missing:
                with conn.cursor() as cur:
                    cur.execute(STATUS_SQL)
                    row = cur.fetchone() or {}

        result: dict[str, Any] = {
            "ok": True,
            "schema_ready": all(present.values()),
            "tables": present,
            "counts": {},
            "last_ingest": None,
            "last_snapshot": None,
            "last_reconciliation": None,
            "movement_range": {"from": None, "to": None},
        }
        if [name for name, exists in present.items() if not exists]:
            result["detail"] = (
                "The Supabase project is missing some Stox tables. Apply the "
                "Stox migration on the System health screen."
            )
            return result

        result["counts"] = {key: int(row.get(key) or 0) for key in
                            ("movements", "snapshots", "prices", "issues", "runs")}
        result["last_snapshot"] = {
            "date": _day(row.get("snap_date")),
            "branches": int(row.get("snap_branches") or 0),
        }
        result["movement_range"] = {"from": _day(row.get("move_from")),
                                   "to": _day(row.get("move_to"))}
        ingest = row.get("last_ingest")
        if ingest:
            result["last_ingest"] = {
                "status": ingest.get("status"),
                "started_at": ingest.get("started_at"),
                "finished_at": ingest.get("finished_at"),
                "rows_read": int(ingest.get("rows_read") or 0),
                "rows_written": int(ingest.get("rows_written") or 0),
                "message": ingest.get("message"),
            }
        run = row.get("last_reconciliation")
        if run:
            result["last_reconciliation"] = {
                "id": run.get("id"),
                "report_date": _day(run.get("report_date")),
                "branch_code": run.get("branch_code"),
                "status": run.get("status"),
                "line_count": int(run.get("line_count") or 0),
                "variance_count": int(run.get("variance_count") or 0),
                "incomplete_count": int(run.get("incomplete_count") or 0),
                "variance_value": _num(run.get("variance_value")),
                "created_at": run.get("created_at"),
            }
        if result["counts"]["movements"] == 0:
            result["detail"] = (
                "The stock movement table is empty. The ingestion agent has not "
                "copied iTrade transactions yet."
            )
        elif result["counts"]["snapshots"] == 0:
            result["detail"] = (
                "Movements are loaded but there are no daily stock snapshots, so "
                "the actual closing stock cannot be checked."
            )
        return result

    def branches(self) -> list[dict[str, Any]]:
        """Branch codes that have any real data."""
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    select code, name from (
                      select outlet_code as code, outlet_name as name from outlets
                      where outlet_code is not null
                      union
                      select branch_code as code, null as name from stox_movements
                      group by branch_code
                      union
                      select branch_code as code, null as name from stox_stock_snapshots
                      group by branch_code
                    ) t where code is not null order by code
                    """
                )
                return [{"code": r["code"], "name": r["name"]} for r in cur.fetchall()]

    # ---------- items ----------
    def items(self, q: str = "", page: int = 1, size: int = 50,
              missing: str = "") -> dict[str, Any]:
        page = max(1, page)
        size = max(1, min(200, size))
        where, args = [], []
        if q.strip():
            like = f"%{q.strip()}%"
            where.append(
                "(p.item_no ilike %s or p.title ilike %s or p.barcode ilike %s "
                "or exists (select 1 from product_identifiers pi where pi.product_id = p.id "
                "and pi.identifier_value ilike %s))"
            )
            args += [like, like, like, like]
        if missing == "cost":
            where.append("not exists (select 1 from stox_branch_prices bp "
                         "where bp.item_key = coalesce(p.item_no, p.barcode) and bp.cost_price is not null)")
        elif missing == "unit":
            where.append("(p.cf is null or p.cf <= 0 or p.unit is null or p.unit = '')")
        elif missing == "barcode":
            where.append("(p.barcode is null or p.barcode = '')")
        elif missing == "stock":
            where.append(
                "not exists (select 1 from stox_stock_snapshots s "
                "where s.item_key = coalesce(p.item_no, p.barcode))"
            )
        clause = (" where " + " and ".join(where)) if where else ""
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(f"select count(*) as n from products p{clause}", args)
                total = int(cur.fetchone()["n"])
                cur.execute(
                    f"""
                    select p.id::text as id, p.item_no, p.title, p.barcode, p.cf, p.unit,
                           p.category, p.status, p.master_source,
                           (select count(*) from product_identifiers pi
                             where pi.product_id = p.id) as barcode_count,
                           (select round(sum(bp.selling_price), 2) from stox_branch_prices bp
                             where bp.item_key = coalesce(p.item_no, p.barcode)
                               and bp.effective_from = (select max(effective_from) from stox_branch_prices)) as price,
                           (select round(sum(s.qty), 2) from stox_stock_snapshots s
                             where s.item_key = coalesce(p.item_no, p.barcode)
                               and s.snapshot_date = (select max(snapshot_date) from stox_stock_snapshots)) as stock
                    from products p{clause}
                    order by p.item_no nulls last, p.title
                    limit %s offset %s
                    """,
                    args + [size, (page - 1) * size],
                )
                rows = cur.fetchall()
        return {"total": total, "page": page, "size": size,
                "items": [{**r, "price": _round(r["price"]), "stock": _round(r["stock"])}
                          for r in rows]}

    def barcodes(self, q: str = "", page: int = 1, size: int = 50) -> dict[str, Any]:
        page = max(1, page)
        size = max(1, min(200, size))
        where, args = [], []
        if q.strip():
            like = f"%{q.strip()}%"
            where.append("(pi.identifier_value ilike %s or p.title ilike %s or p.item_no ilike %s)")
            args += [like, like, like]
        clause = (" where " + " and ".join(where)) if where else ""
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    f"select count(*) as n from product_identifiers pi "
                    f"join products p on p.id = pi.product_id{clause}", args)
                total = int(cur.fetchone()["n"])
                cur.execute(
                    f"""
                    select pi.identifier_value as barcode, pi.identifier_type, pi.source_system,
                           pi.is_primary, p.item_no, p.title, p.cf, p.unit,
                           (select count(*) from product_identifiers x
                             where x.product_id = p.id) as units_on_item
                    from product_identifiers pi
                    join products p on p.id = pi.product_id{clause}
                    order by p.item_no nulls last, pi.is_primary desc
                    limit %s offset %s
                    """,
                    args + [size, (page - 1) * size],
                )
                rows = cur.fetchall()
        return {"total": total, "page": page, "size": size, "rows": rows}

    def item_profile(self, item_key: str) -> dict[str, Any] | None:
        present = self.present()
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "select id::text as id, item_no, title, barcode, cf, unit, category, "
                    "status, scale_plu, master_source from products "
                    "where item_no = %s or barcode = %s limit 1",
                    (item_key, item_key),
                )
                product = cur.fetchone()
                if product is None:
                    return None
                cur.execute(
                    "select identifier_type, identifier_value, source_system, is_primary "
                    "from product_identifiers where product_id = %s::uuid order by is_primary desc",
                    (product["id"],),
                )
                product["identifiers"] = cur.fetchall()

                product["prices"] = []
                product["stock"] = []
                product["movement_totals"] = []
                if present["stox_branch_prices"]:
                    cur.execute(
                        "select branch_code, selling_price, cost_price, effective_from "
                        "from stox_branch_prices where item_key = %s "
                        "order by branch_code, effective_from desc",
                        (item_key,),
                    )
                    product["prices"] = [
                        {**r, "effective_from": _day(r["effective_from"])}
                        for r in cur.fetchall()
                    ]
                if present["stox_stock_snapshots"]:
                    cur.execute(
                        "select branch_code, snapshot_date, qty, value "
                        "from stox_stock_snapshots where item_key = %s "
                        "order by snapshot_date desc, branch_code limit 60",
                        (item_key,),
                    )
                    product["stock"] = [
                        {**r, "snapshot_date": _day(r["snapshot_date"])}
                        for r in cur.fetchall()
                    ]
                if present["stox_movements"]:
                    cur.execute(
                        "select branch_code, txn_type, count(*) as lines, "
                        "round(sum(base_qty), 2) as qty, min(txn_date) as first_day, "
                        "max(txn_date) as last_day "
                        "from stox_movements where item_key = %s "
                        "group by branch_code, txn_type order by branch_code, txn_type",
                        (item_key,),
                    )
                    product["movement_totals"] = [
                        {**r, "first_day": _day(r["first_day"]),
                         "last_day": _day(r["last_day"]), "qty": _round(r["qty"])}
                        for r in cur.fetchall()
                    ]
        product["item_key"] = item_key
        product["conversion"] = _round(product["cf"])
        return product

    # ---------- movements ----------
    def movements(self, txn_type: str = "", branch: str = "", since: str = "",
                  until: str = "", q: str = "", page: int = 1,
                  size: int = 50) -> dict[str, Any]:
        page = max(1, page)
        size = max(1, min(200, size))
        where, args = [], []
        if txn_type:
            where.append("m.txn_type = %s")
            args.append(txn_type)
        if branch:
            where.append("m.branch_code = %s")
            args.append(branch)
        if since:
            where.append("m.txn_date >= %s")
            args.append(since)
        if until:
            where.append("m.txn_date <= %s")
            args.append(until)
        if q.strip():
            like = f"%{q.strip()}%"
            where.append("(m.item_key ilike %s or m.barcode ilike %s or m.source_doc_no ilike %s)")
            args += [like, like, like]
        clause = (" where " + " and ".join(where)) if where else ""
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(f"select count(*) as n from stox_movements m{clause}", args)
                total = int(cur.fetchone()["n"])
                cur.execute(
                    f"""
                    select m.id, m.txn_date, m.txn_type, m.branch_code, m.item_key,
                           m.barcode, m.qty, m.unit, m.conversion, m.base_qty,
                           m.unit_cost, m.unit_price, m.source_doc_no, m.source_table,
                           m.reference, p.title
                    from stox_movements m
                    left join lateral (
                      select title from products where item_no = m.item_key or barcode = m.item_key limit 1
                    ) p on true{clause}
                    order by m.txn_date desc, m.id desc
                    limit %s offset %s
                    """,
                    args + [size, (page - 1) * size],
                )
                rows = [
                    {**r, "txn_date": _day(r["txn_date"]),
                     "qty": _round(r["qty"]), "base_qty": _round(r["base_qty"]),
                     "conversion": _round(r["conversion"]),
                     "unit_cost": _round(r["unit_cost"]),
                     "unit_price": _round(r["unit_price"])}
                    for r in cur.fetchall()
                ]
                cur.execute(
                    f"""
                    select m.txn_type, count(*) as lines,
                           round(sum(m.base_qty), 2) as qty,
                           round(sum(m.base_qty * coalesce(m.unit_cost, 0)), 2) as value
                    from stox_movements m{clause}
                    group by m.txn_type order by m.txn_type
                    """,
                    args,
                )
                by_type = [dict(r) for r in cur.fetchall()]
                cur.execute(
                    f"""
                    select m.branch_code, count(*) as lines,
                           round(sum(m.base_qty), 2) as qty
                    from stox_movements m{clause}
                    group by m.branch_code order by m.branch_code
                    """,
                    args,
                )
                by_branch = [dict(r) for r in cur.fetchall()]
        return {"total": total, "page": page, "size": size, "rows": rows,
                "by_type": by_type, "by_branch": by_branch}

    # ---------- reconciliation ----------
    def _recon_rows(self, conn, branch: str, report_day: str) -> tuple[list[dict[str, Any]], str | None]:
        """Compute every line for one branch and one day. No writes."""
        with conn.cursor() as cur:
            cur.execute(
                "select max(snapshot_date) as d from stox_stock_snapshots "
                "where branch_code = %s and snapshot_date < %s",
                (branch, report_day),
            )
            row = cur.fetchone()
            opening_day = row["d"] if row else None

        window_start = opening_day or report_day
        cur = conn.cursor()
        cur.execute(
            """
            with mv as (
              select item_key,
                     sum(case when txn_type = 'GRN' then base_qty else 0 end) as grn_qty,
                     sum(case when txn_type = 'SALES_RETURN' then base_qty else 0 end) as sales_return_qty,
                     sum(case when txn_type = 'TRANSFER_IN' then base_qty else 0 end) as transfer_in_qty,
                     sum(case when txn_type = 'ADJUSTMENT_POS' then base_qty else 0 end) as adjustment_pos_qty,
                     sum(case when txn_type = 'SALES' then base_qty else 0 end) as sales_qty,
                     sum(case when txn_type = 'PURCHASE_RETURN' then base_qty else 0 end) as purchase_return_qty,
                     sum(case when txn_type = 'TRANSFER_OUT' then base_qty else 0 end) as transfer_out_qty,
                     sum(case when txn_type = 'DAMAGE' then base_qty else 0 end) as damage_qty,
                     sum(case when txn_type = 'ADJUSTMENT_NEG' then base_qty else 0 end) as adjustment_neg_qty,
                     avg(unit_cost) as unit_cost,
                     max(barcode) as barcode,
                     count(*) as movement_lines
              from stox_movements
              where branch_code = %s and txn_date > %s and txn_date <= %s
                and txn_type = any(%s)
              group by item_key
            ), op as (
              select item_key, qty, barcode from stox_stock_snapshots
              where branch_code = %s and snapshot_date = %s
            ), cl as (
              select item_key, qty, barcode from stox_stock_snapshots
              where branch_code = %s and snapshot_date = %s
            ), keys as (
              select item_key from mv union select item_key from op union select item_key from cl
            )
            select k.item_key,
                   op.qty as opening_qty, cl.qty as actual_qty,
                   mv.grn_qty, mv.sales_return_qty, mv.transfer_in_qty, mv.adjustment_pos_qty,
                   mv.sales_qty, mv.purchase_return_qty, mv.transfer_out_qty, mv.damage_qty,
                   mv.adjustment_neg_qty, mv.unit_cost, mv.movement_lines,
                   coalesce(cl.barcode, op.barcode, mv.barcode) as barcode,
                   p.title
            from keys k
            left join mv on mv.item_key = k.item_key
            left join op on op.item_key = k.item_key
            left join cl on cl.item_key = k.item_key
            left join lateral (
              select title from products where item_no = k.item_key or barcode = k.item_key limit 1
            ) p on true
            order by k.item_key
            """,
            (branch, window_start, report_day, VERIFIED_TYPES,
             branch, opening_day, branch, report_day),
        )
        raw = cur.fetchall()
        cur.close()

        lines: list[dict[str, Any]] = []
        for row in raw:
            opening = _round(row["opening_qty"])
            actual = _round(row["actual_qty"])
            stock_in = sum(_num(row[key]) for key in STOCK_IN.values())
            stock_out = sum(_num(row[key]) for key in STOCK_OUT.values())
            expected = None if opening is None else round(opening + stock_in - stock_out, 4)
            variance = None if expected is None or actual is None else round(actual - expected, 4)
            cost = _round(row["unit_cost"])
            note = ""
            if opening is None:
                status = "incomplete"
                note = "No stock snapshot before this date, so the opening stock is unknown."
            elif actual is None:
                status = "incomplete"
                note = "No stock snapshot for this date, so the closing stock is unknown."
            elif (row["movement_lines"] or 0) == 0 and abs(variance or 0) > 0.0001:
                status = "incomplete"
                note = "Stock changed but no transaction explains it. Check the source day."
            elif abs(variance or 0) <= 0.0001:
                status = "matched"
            else:
                status = "variance"
            lines.append({
                "item_key": row["item_key"],
                "item_title": row["title"],
                "barcode": row["barcode"],
                "opening_qty": opening,
                "grn_qty": _round(row["grn_qty"]) or 0,
                "sales_return_qty": _round(row["sales_return_qty"]) or 0,
                "transfer_in_qty": _round(row["transfer_in_qty"]) or 0,
                "adjustment_pos_qty": _round(row["adjustment_pos_qty"]) or 0,
                "sales_qty": _round(row["sales_qty"]) or 0,
                "purchase_return_qty": _round(row["purchase_return_qty"]) or 0,
                "transfer_out_qty": _round(row["transfer_out_qty"]) or 0,
                "damage_qty": _round(row["damage_qty"]) or 0,
                "adjustment_neg_qty": _round(row["adjustment_neg_qty"]) or 0,
                "expected_qty": expected,
                "actual_qty": actual,
                "variance_qty": variance,
                "unit_cost": cost,
                "variance_value": None if variance is None else round(variance * (cost or 0), 4),
                "status": status,
                "note": note,
            })
        return lines, _day(opening_day)

    def reconciliation_preview(self, report_day: str, branch: str,
                               page: int = 1, size: int = 100,
                               status: str = "", q: str = "") -> dict[str, Any]:
        with self._connect() as conn:
            lines, opening_day = self._recon_rows(conn, branch, report_day)
        summary = self._summarise(lines)
        rows = lines
        if status:
            rows = [row for row in rows if row["status"] == status]
        if q.strip():
            needle = q.strip().lower()
            rows = [row for row in rows
                    if needle in str(row["item_key"]).lower()
                    or needle in str(row["item_title"] or "").lower()
                    or needle in str(row["barcode"] or "")]
        rows.sort(key=lambda row: abs(row["variance_value"] or 0), reverse=True)
        size = max(1, min(500, size))
        page = max(1, page)
        start = (page - 1) * size
        return {"summary": summary, "total": len(rows), "page": page, "size": size,
                "opening_from": opening_day, "report_date": report_day,
                "branch_code": branch, "rows": rows[start:start + size]}

    @staticmethod
    def _summarise(lines: list[dict[str, Any]]) -> dict[str, Any]:
        matched = sum(1 for row in lines if row["status"] == "matched")
        variance = [row for row in lines if row["status"] == "variance"]
        incomplete = [row for row in lines if row["status"] == "incomplete"]
        return {
            "lines": len(lines),
            "matched": matched,
            "variance": len(variance),
            "incomplete": len(incomplete),
            "variance_value": round(sum(_num(row["variance_value"]) for row in variance), 2),
            "variance_units": round(sum(_num(row["variance_qty"]) for row in variance), 2),
        }

    def run_reconciliation(self, report_day: str, branch: str) -> dict[str, Any]:
        """Compute, then save the run and its lines. Source data is not changed."""
        run_id = str(uuid.uuid4())
        with self._connect() as conn:
            lines, opening_day = self._recon_rows(conn, branch, report_day)
            summary = self._summarise(lines)
            with conn.cursor() as cur:
                cur.execute(
                    "insert into stox_reconciliation_runs (id, report_date, branch_code, status, "
                    "opening_from, line_count, matched_count, variance_count, incomplete_count, "
                    "variance_value, finished_at) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())",
                    (run_id, report_day, branch, "complete", opening_day, summary["lines"],
                     summary["matched"], summary["variance"], summary["incomplete"],
                     summary["variance_value"]),
                )
                if lines:
                    cur.executemany(
                        "insert into stox_reconciliation_lines (run_id, branch_code, item_key, "
                        "item_title, barcode, opening_qty, grn_qty, sales_return_qty, transfer_in_qty, "
                        "adjustment_pos_qty, sales_qty, purchase_return_qty, transfer_out_qty, "
                        "damage_qty, adjustment_neg_qty, expected_qty, actual_qty, variance_qty, "
                        "unit_cost, variance_value, status, note) values "
                        "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, "
                        "%s, %s, %s, %s)",
                        [(run_id, branch, row["item_key"], row["item_title"], row["barcode"],
                          row["opening_qty"], row["grn_qty"], row["sales_return_qty"],
                          row["transfer_in_qty"], row["adjustment_pos_qty"], row["sales_qty"],
                          row["purchase_return_qty"], row["transfer_out_qty"], row["damage_qty"],
                          row["adjustment_neg_qty"], row["expected_qty"], row["actual_qty"],
                          row["variance_qty"], row["unit_cost"], row["variance_value"],
                          row["status"], row["note"]) for row in lines],
                    )
            conn.commit()
        return {"id": run_id, "report_date": report_day, "branch_code": branch,
                "opening_from": opening_day, "summary": summary,
                "note": ("Saved. Source rows were only read."
                         if lines else "No item had both stock and transactions on this day.")}

    def runs(self, page: int = 1, size: int = 25) -> dict[str, Any]:
        page = max(1, page)
        size = max(1, min(100, size))
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("select count(*) as n from stox_reconciliation_runs")
                total = int(cur.fetchone()["n"])
                cur.execute(
                    "select id::text, report_date, branch_code, status, line_count, matched_count, "
                    "variance_count, incomplete_count, variance_value, created_at "
                    "from stox_reconciliation_runs order by created_at desc limit %s offset %s",
                    (size, (page - 1) * size),
                )
                rows = [{**r, "report_date": _day(r["report_date"]),
                         "created_at": r["created_at"].isoformat() if r["created_at"] else None,
                         "variance_value": _round(r["variance_value"])} for r in cur.fetchall()]
        return {"total": total, "page": page, "size": size, "rows": rows}

    def run_lines(self, run_id: str, status: str = "", q: str = "",
                  page: int = 1, size: int = 100) -> dict[str, Any]:
        page = max(1, page)
        size = max(1, min(500, size))
        where, args = ["run_id = %s::uuid"], [run_id]
        if status:
            where.append("status = %s")
            args.append(status)
        if q.strip():
            like = f"%{q.strip()}%"
            where.append("(item_key ilike %s or item_title ilike %s or barcode ilike %s)")
            args += [like, like, like]
        clause = " where " + " and ".join(where)
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(f"select count(*) as n from stox_reconciliation_lines{clause}", args)
                total = int(cur.fetchone()["n"])
                cur.execute(
                    f"select * from stox_reconciliation_lines{clause} "
                    "order by abs(coalesce(variance_value, 0)) desc, item_key limit %s offset %s",
                    args + [size, (page - 1) * size],
                )
                rows = cur.fetchall()
        return {"total": total, "page": page, "size": size, "rows": rows}

    # ---------- detection ----------
    def detect(self) -> dict[str, Any]:
        """Rebuild the STOX findings. Only rows this method made are removed."""
        found: dict[str, int] = {}
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("delete from stox_issues where status = 'open' and run_id is null")

                cur.execute(
                    """
                    with latest as (select max(snapshot_date) as d from stox_stock_snapshots)
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'negative_stock', 'High', s.branch_code, s.item_key,
                           s.barcode, 'Closing stock is negative on ' || s.snapshot_date,
                           round(s.qty * coalesce(s.value, 0), 2), 'stox_stock_snapshots'
                    from stox_stock_snapshots s, latest
                    where s.snapshot_date = latest.d and s.qty < 0
                    """
                )
                found["negative_stock"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'selling_below_cost', 'High', m.branch_code, m.item_key,
                           max(m.barcode),
                           'Sold below cost on ' || count(distinct m.txn_date) || ' day(s)',
                           round(sum((m.unit_price - m.unit_cost) * abs(m.base_qty)), 2),
                           'stox_movements'
                    from stox_movements m
                    where m.txn_type = 'SALES' and m.unit_price is not null
                      and m.unit_cost is not null and m.unit_price < m.unit_cost
                    group by m.branch_code, m.item_key
                    """
                )
                found["selling_below_cost"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'missing_item_mapping', 'Medium', m.branch_code, m.item_key,
                           max(m.barcode), 'Transaction item is not in the product master',
                           round(sum(abs(m.base_qty)), 2), 'stox_movements'
                    from stox_movements m
                    where not exists (select 1 from products p
                                      where p.item_no = m.item_key or p.barcode = m.item_key)
                    group by m.branch_code, m.item_key
                    """
                )
                found["missing_item_mapping"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'duplicate_transaction', 'Medium', m.branch_code, m.item_key,
                           max(m.barcode),
                           'Document ' || m.source_doc_no || ' has ' || count(*) || ' ' ||
                           m.txn_type || ' lines for this item',
                           round(sum(abs(m.base_qty)), 2), m.source_doc_no
                    from stox_movements m
                    where m.source_doc_no is not null
                    group by m.branch_code, m.item_key, m.txn_type, m.source_doc_no
                    having count(*) > 1
                    """
                )
                found["duplicate_transaction"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'incorrect_unit_conversion', 'Medium', m.branch_code,
                           m.item_key, max(m.barcode),
                           'Quantity x conversion does not equal the base quantity',
                           round(sum(abs(m.base_qty - m.qty * m.conversion)), 2), 'stox_movements'
                    from stox_movements m
                    where m.conversion is not null
                      and (m.conversion <= 0 or abs(m.base_qty - m.qty * m.conversion) > 0.01)
                    group by m.branch_code, m.item_key
                    """
                )
                found["incorrect_unit_conversion"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'unexplained_variance', 'High', l.branch_code, l.item_key,
                           l.barcode,
                           'Variance of ' || l.variance_qty || ' against expected stock for ' ||
                           r.report_date,
                           l.variance_value, 'stox_reconciliation_runs'
                    from stox_reconciliation_lines l
                    join stox_reconciliation_runs r on r.id = l.run_id
                    where l.status = 'variance' and r.id = (
                      select id from stox_reconciliation_runs
                      order by created_at desc limit 1)
                    """
                )
                found["unexplained_variance"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, amount, source_ref)
                    select 'exception', 'branch_inconsistency', 'Medium', null, l.item_key,
                           max(l.barcode),
                           'Branches disagree on this item: ' ||
                           count(*) filter (where l.status = 'variance') || ' variance, ' ||
                           count(*) filter (where l.status = 'incomplete') || ' incomplete',
                           round(sum(coalesce(l.variance_value, 0)), 2), 'stox_reconciliation_runs'
                    from stox_reconciliation_lines l
                    where l.run_id in (select id from stox_reconciliation_runs
                                       order by created_at desc limit 8)
                    group by l.item_key
                    having count(distinct l.branch_code) > 1
                       and count(*) filter (where l.status <> 'matched') > 1
                    """
                )
                found["branch_inconsistency"] = cur.rowcount

                # ----- data quality -----
                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, item_key, item_title, barcode,
                                             detail, source_ref)
                    select 'quality', 'missing_master_data', 'Medium', p.item_no, p.title, p.barcode,
                           'Master fields missing: ' ||
                           concat_ws(', ',
                             case when p.title is null or p.title = '' then 'title' end,
                             case when p.category is null or p.category = '' then 'category' end,
                             case when p.unit is null or p.unit = '' then 'unit' end,
                             case when p.cf is null or p.cf::text = '' then 'conversion' end),
                           'products'
                    from products p
                    where p.title is null or p.title = '' or p.category is null or p.category = ''
                       or p.unit is null or p.unit = '' or p.cf is null
                    """
                )
                found["missing_master_data"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, item_key, item_title, barcode,
                                             detail, source_ref)
                    select 'quality', 'invalid_barcode', 'High', p.item_no, p.title, p.barcode,
                           'Barcode is not 8, 12, 13 or 14 digits', 'products'
                    from products p
                    where p.barcode is not null and p.barcode <> ''
                      and (p.barcode !~ '^[0-9]+$' or length(p.barcode) not in (8, 12, 13, 14))
                    """
                )
                found["invalid_barcode"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, item_key, item_title, barcode,
                                             detail, amount, source_ref)
                    select 'quality', 'invalid_price', 'High', bp.item_key, max(p.title), max(bp.barcode),
                           'Selling price is zero, negative or below cost',
                           round(sum(coalesce(bp.selling_price, 0)), 2), 'stox_branch_prices'
                    from stox_branch_prices bp
                    left join products p on p.item_no = bp.item_key or p.barcode = bp.item_key
                    where bp.selling_price is null or bp.selling_price <= 0
                       or (bp.cost_price is not null and bp.selling_price < bp.cost_price)
                    group by bp.item_key
                    """
                )
                found["invalid_price"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, source_ref)
                    select 'quality', 'missing_transaction_reference', 'Medium', m.branch_code,
                           m.item_key, max(m.barcode),
                           'Transaction has no source document number', 'stox_movements'
                    from stox_movements m
                    where m.source_doc_no is null or m.source_doc_no = ''
                    group by m.branch_code, m.item_key
                    """
                )
                found["missing_transaction_reference"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, source_ref)
                    select 'quality', 'incomplete_snapshot', 'High', s.branch_code, s.item_key,
                           s.barcode, 'Stock snapshot has no quantity', 'stox_stock_snapshots'
                    from stox_stock_snapshots s
                    where s.qty is null
                    """
                )
                found["incomplete_snapshot"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, source_ref)
                    select 'quality', 'unrecognized_transaction_type', 'High', m.branch_code,
                           m.item_key, max(m.barcode),
                           'Transaction type ' || m.txn_type || ' is not in the verified list',
                           'stox_movements'
                    from stox_movements m
                    where not (m.txn_type = any(%s))
                    group by m.branch_code, m.item_key, m.txn_type
                    """,
                    (VERIFIED_TYPES,),
                )
                found["unrecognized_transaction_type"] = cur.rowcount

                cur.execute(
                    """
                    insert into stox_issues (kind, code, severity, branch_code, item_key, barcode,
                                             detail, source_ref)
                    select 'quality', 'missing_unit', 'Medium', null, m.item_key, max(m.barcode),
                           'Unit or conversion is missing on a transaction', 'stox_movements'
                    from stox_movements m
                    where m.unit is null or m.unit = '' or m.conversion is null or m.conversion <= 0
                    group by m.item_key
                    """
                )
                found["missing_unit"] = cur.rowcount
            conn.commit()
        return {"ok": True, "found": found,
                "total": sum(int(value) for value in found.values())}

    def issues(self, kind: str = "", code: str = "", branch: str = "", q: str = "",
               page: int = 1, size: int = 50) -> dict[str, Any]:
        page = max(1, page)
        size = max(1, min(200, size))
        where, args = [], []
        if kind:
            where.append("kind = %s")
            args.append(kind)
        if code:
            where.append("code = %s")
            args.append(code)
        if branch:
            where.append("branch_code = %s")
            args.append(branch)
        if q.strip():
            like = f"%{q.strip()}%"
            where.append("(item_key ilike %s or item_title ilike %s or barcode ilike %s "
                         "or detail ilike %s)")
            args += [like, like, like, like]
        clause = (" where " + " and ".join(where)) if where else ""
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(f"select count(*) as n from stox_issues{clause}", args)
                total = int(cur.fetchone()["n"])
                cur.execute(
                    f"select id, detected_at, kind, code, severity, branch_code, item_key, "
                    f"item_title, barcode, detail, amount, source_ref, status from stox_issues"
                    f"{clause} order by detected_at desc, severity, id limit %s offset %s",
                    args + [size, (page - 1) * size],
                )
                rows = [{**r, "detected_at": r["detected_at"].isoformat() if r["detected_at"] else None,
                         "amount": _round(r["amount"])} for r in cur.fetchall()]
                cur.execute(
                    f"select kind, code, count(*) as n, round(sum(amount), 2) as amount "
                    f"from stox_issues{clause} group by kind, code order by n desc", args)
                by_code = [dict(r) for r in cur.fetchall()]
        return {"total": total, "page": page, "size": size, "rows": rows, "by_code": by_code}

    # ---------- reports ----------
    REPORT_KINDS = (
        "daily-reconciliation",
        "historical-reconciliation",
        "item-discrepancy",
        "branch-comparison",
        "negative-stock",
        "cost-anomaly",
        "data-quality",
    )

    def report(self, kind: str, branch: str = "", limit: int = 500) -> dict[str, Any]:
        """Every report is a query over saved rows. Nothing is estimated."""
        limit = max(1, min(2000, limit))
        present = self.present()
        queries: dict[str, tuple[str, str, list[Any]]] = {
            "daily-reconciliation": (
                "Daily reconciliation",
                "select r.report_date as day, r.branch_code as branch, r.line_count as lines, "
                "r.matched_count as matched, r.variance_count as variance, "
                "r.incomplete_count as incomplete, r.variance_value as variance_value "
                "from stox_reconciliation_runs r where r.id in ("
                "  select distinct on (branch_code) id from stox_reconciliation_runs "
                "  order by branch_code, created_at desc) "
                "order by r.report_date desc limit %s",
                [],
            ),
            "historical-reconciliation": (
                "Historical reconciliation",
                "select report_date as day, branch_code as branch, line_count as lines, "
                "matched_count as matched, variance_count as variance, "
                "incomplete_count as incomplete, variance_value as variance_value, "
                "created_at as saved_at from stox_reconciliation_runs "
                "order by created_at desc limit %s",
                [],
            ),
            "item-discrepancy": (
                "Item discrepancies, latest run",
                "select l.branch_code as branch, l.item_key, l.item_title, l.barcode, "
                "l.opening_qty, l.expected_qty, l.actual_qty, l.variance_qty, "
                "l.variance_value, l.status, l.note "
                "from stox_reconciliation_lines l "
                "where l.run_id = (select id from stox_reconciliation_runs "
                "                  order by created_at desc limit 1) "
                "and l.status <> 'matched' "
                "order by abs(coalesce(l.variance_value, 0)) desc limit %s",
                [],
            ),
            "branch-comparison": (
                "Branch comparison, latest run per branch",
                "select r.branch_code as branch, r.report_date as day, r.line_count as lines, "
                "r.matched_count as matched, r.variance_count as variance, "
                "r.incomplete_count as incomplete, r.variance_value as variance_value "
                "from stox_reconciliation_runs r where r.id in ("
                "  select distinct on (branch_code) id from stox_reconciliation_runs "
                "  order by branch_code, created_at desc) order by r.branch_code limit %s",
                [],
            ),
            "negative-stock": (
                "Negative stock, latest snapshot",
                "select s.snapshot_date as day, s.branch_code as branch, s.item_key, "
                "s.barcode, p.title as item_title, s.qty, s.value, "
                "round(s.qty * coalesce(s.value, 0), 2) as amount "
                "from stox_stock_snapshots s "
                "left join products p on p.item_no = s.item_key or p.barcode = s.item_key "
                "where s.snapshot_date = (select max(snapshot_date) from stox_stock_snapshots) "
                "and s.qty < 0 "
                "order by s.qty limit %s",
                [],
            ),
            "cost-anomaly": (
                "Cost anomalies: sales below cost",
                "select m.branch_code as branch, m.item_key, m.barcode, p.title as item_title, "
                "count(*) as lines, round(sum(abs(m.base_qty)), 2) as units, "
                "round(avg(m.unit_cost), 4) as unit_cost, round(avg(m.unit_price), 4) as unit_price, "
                "round(sum((m.unit_price - m.unit_cost) * abs(m.base_qty)), 2) as loss "
                "from stox_movements m "
                "left join products p on p.item_no = m.item_key or p.barcode = m.item_key "
                "where m.txn_type = 'SALES' and m.unit_price is not null "
                "and m.unit_cost is not null and m.unit_price < m.unit_cost "
                "group by m.branch_code, m.item_key, m.barcode, p.title "
                "order by loss limit %s",
                [],
            ),
            "data-quality": (
                "Data quality findings",
                "select code, severity, count(*) as findings, "
                "round(sum(amount), 2) as amount, max(detected_at) as last_seen "
                "from stox_issues where kind = 'quality' "
                "group by code, severity order by findings desc limit %s",
                [],
            ),
        }
        if kind not in queries:
            raise ValueError(f"Unknown report: {kind}")
        title, sql, args = queries[kind]
        needed = {
            "daily-reconciliation": ["stox_reconciliation_runs"],
            "historical-reconciliation": ["stox_reconciliation_runs"],
            "item-discrepancy": ["stox_reconciliation_lines", "stox_reconciliation_runs"],
            "branch-comparison": ["stox_reconciliation_runs"],
            "negative-stock": ["stox_stock_snapshots"],
            "cost-anomaly": ["stox_movements"],
            "data-quality": ["stox_issues"],
        }[kind]
        if not all(present.get(name) for name in needed):
            return {"kind": kind, "title": title, "columns": [], "rows": [],
                    "detail": "The tables this report needs do not exist yet. Apply the Stox migration."}
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, args + [limit])
                rows = []
                for row in cur.fetchall():
                    rows.append({key: (_day(value) if isinstance(value, date) else value)
                                 for key, value in row.items()})
        if kind == "daily-reconciliation" and branch:
            rows = [row for row in rows if row.get("branch") == branch]
        columns = list(rows[0].keys()) if rows else []
        return {"kind": kind, "title": title, "columns": columns, "rows": rows,
                "detail": "" if rows else "This report has no rows yet. Save a reconciliation run or check the source data."}
