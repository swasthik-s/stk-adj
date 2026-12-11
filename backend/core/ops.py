"""
ops.py — warehouse, chart of accounts, periods, people, production, assets
and CRM.

The class builds on `ERP` for the connection, the audit row and the ledger
posting, so there is one SQL dialect and one place where a locked period is
refused.

Every rule below is checked from the saved rows. When a rule fails the caller
gets a clear message and nothing is written.
"""

from __future__ import annotations

import calendar
import re
import sqlite3
from datetime import date, datetime
from typing import Any

from .erp import (
    EPS,
    FACTORY_ACCOUNTS,
    ERP,
    _day,
    _id,
    _num,
    _number,
    _round,
    _text,
    now,
)

OPS_TABLES = (
    "stox_bins",
    "stox_putaway",
    "stox_stock_counts",
    "stox_count_lines",
    "stox_supplier_returns",
    "stox_return_lines",
    "stox_accounts",
    "stox_periods",
    "stox_employees",
    "stox_leave",
    "stox_boms",
    "stox_bom_lines",
    "stox_production_orders",
    "stox_assets",
    "stox_depreciation",
    "stox_customers",
    "stox_crm_activities",
)

BIN_KINDS = ("shelf", "floor", "chiller", "freezer", "quarantine", "returns")
ACCOUNT_KINDS = ("asset", "liability", "equity", "income", "expense")
EMPLOYEE_STATUSES = ("active", "on_leave", "left")
LEAVE_KINDS = ("annual", "sick", "unpaid", "emergency", "other")
LEAVE_STATUSES = ("pending", "approved", "refused")
PRODUCTION_STATUSES = ("planned", "in_progress", "done", "cancelled")
ASSET_STATUSES = ("active", "disposed")
CRM_KINDS = ("note", "call", "visit", "email", "complaint", "meeting")


def _month(value: Any) -> str:
    text = _text(value, 7)
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", text):
        raise ValueError("A period must look like 2026-12.")
    return text


def _month_end(period: str) -> str:
    year, month = int(period[:4]), int(period[5:])
    return date(year, month, calendar.monthrange(year, month)[1]).isoformat()


class Ops(ERP):
    """Warehouse and the seven enterprise modules. One connection per call."""

    # ---------- schema ----------
    def present(self) -> dict[str, bool]:  # noqa: D401 - overrides ERP
        conn = self._connect()
        try:
            if isinstance(conn, sqlite3.Connection):
                marks = ", ".join("?" for _ in OPS_TABLES)
                rows = conn.execute(
                    f"select name from sqlite_master where type = 'table' and name in ({marks})",
                    OPS_TABLES,
                ).fetchall()
                found = {row[0] for row in rows}
            else:
                with conn.cursor() as cur:
                    cur.execute(
                        "select table_name from information_schema.tables "
                        "where table_schema = 'public' and table_name = any(%s)",
                        (list(OPS_TABLES),),
                    )
                    found = {row["table_name"] for row in cur.fetchall()}
            return {table: table in found for table in OPS_TABLES}
        finally:
            conn.close()

    def status(self) -> dict[str, Any]:
        present = self.present()
        missing = [name for name, ok in present.items() if not ok]
        if missing:
            return {
                "ok": True,
                "schema_ready": False,
                "tables": present,
                "counts": {},
                "detail": (
                    "Supabase is missing: " + ", ".join(missing) +
                    ". Apply the Stox migration on the System health screen."
                ),
            }
        counts: dict[str, int] = {}
        conn = self._connect()
        try:
            if isinstance(conn, sqlite3.Connection):
                for table in OPS_TABLES:
                    row = conn.execute(f"select count(*) from {table}").fetchone()
                    counts[table] = int(row[0] if row else 0)
            else:
                columns = ", ".join(
                    f"(select count(*) from {table}) as {table}" for table in OPS_TABLES
                )
                with conn.cursor() as cur:
                    cur.execute(f"select {columns}")
                    row = cur.fetchone() or {}
                    counts = {table: int(row.get(table) or 0) for table in OPS_TABLES}
        finally:
            conn.close()
        # No shared next step: each screen names its own empty state.
        return {"ok": True, "schema_ready": True, "tables": present,
                "counts": counts, "detail": ""}

    def _list(self, table: str, where: str = "", args: tuple = (),
              order: str = "created_at desc", limit: int = 300) -> list[dict[str, Any]]:
        clause = f" where {where}" if where else ""
        return self._all(
            f"select * from {table}{clause} order by {order} limit {max(1, min(1000, int(limit)))}",
            args,
        )

    def _get(self, table: str, row_id: str, label: str) -> dict[str, Any]:
        row = self._one(f"select * from {table} where id = ?", (row_id,))
        if not row:
            raise ValueError(f"That {label} does not exist.")
        return row

    # ---------- chart of accounts ----------
    def ensure_accounts(self) -> None:
        """Write the factory chart once. A later change is an explicit save."""
        try:
            row = self._one("select id from stox_accounts limit 1")
        except Exception:  # noqa: BLE001 - older schema, nothing to seed
            return
        if row:
            return
        stamp = now()
        for code, name, kind in FACTORY_ACCOUNTS:
            self._insert("stox_accounts", {
                "id": _id(), "code": code, "name": name, "kind": kind,
                "active": 1, "created_at": stamp,
            })

    def accounts(self) -> list[dict[str, Any]]:
        self.ensure_accounts()
        rows = self._all(
            "select a.*, coalesce(l.debit, 0) as debit, coalesce(l.credit, 0) as credit "
            "from stox_accounts a left join (select account, sum(debit) as debit, "
            "sum(credit) as credit from stox_ledger group by account) l on l.account = a.name "
            "order by a.code"
        )
        for row in rows:
            row["balance"] = _round(_num(row["debit"]) - _num(row["credit"]))
        return rows

    def save_account(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        code = _text(payload.get("code"), 20)
        name = _text(payload.get("name"), 120)
        kind = _text(payload.get("kind"), 20) or "expense"
        if not code or not name:
            raise ValueError("An account needs a code and a name.")
        if kind not in ACCOUNT_KINDS:
            raise ValueError(f"Account kind must be one of {', '.join(ACCOUNT_KINDS)}.")
        if self._one("select id from stox_accounts where code = ?", (code,)):
            raise ValueError(f"Account code {code} is already used.")
        if self._one("select id from stox_accounts where name = ?", (name,)):
            raise ValueError(f"Account {name} is already used.")
        account_id = _id()
        self._insert("stox_accounts", {
            "id": account_id, "code": code, "name": name, "kind": kind,
            "active": 1 if payload.get("active", True) else 0, "created_at": now(),
        })
        self.audit(actor, "create", "account", account_id, f"{code} {name}")
        return self._get("stox_accounts", account_id, "account")

    # ---------- periods ----------
    def periods(self) -> dict[str, Any]:
        rows = self._all("select * from stox_periods order by period desc limit 60")
        locked = [row["period"] for row in rows if row["status"] == "locked"]
        return {"rows": rows, "locked": locked, "total": len(rows)}

    def set_period(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        period = _month(payload.get("period"))
        status = _text(payload.get("status"), 10) or "locked"
        if status != "locked":
            raise ValueError(
                "A period can be locked only. Reopening a closed period needs a new document."
            )
        row = self._one("select * from stox_periods where period = ?", (period,))
        if row and row["status"] == "locked":
            return {"period": period, "status": "locked", "detail": "The period is already locked."}
        if row:
            self._write(
                "update stox_periods set status = ?, locked_at = ?, locked_by = ? where period = ?",
                ("locked", now(), actor, period),
            )
        else:
            self._insert("stox_periods", {
                "id": _id(), "period": period, "status": "locked",
                "locked_at": now(), "locked_by": actor,
            })
        self.audit(actor, "lock", "period", period, "Period locked")
        return {"period": period, "status": "locked", "detail": f"Period {period} is now locked."}

    # ---------- warehouse: bins ----------
    def bins(self, branch: str = "") -> list[dict[str, Any]]:
        if branch.strip():
            return self._all(
                "select b.*, coalesce(s.qty, 0) as putaway_qty from stox_bins b "
                "left join (select bin_id, sum(qty) as qty from stox_putaway group by bin_id) s "
                "on s.bin_id = b.id where b.branch_code = ? order by b.code", (branch.strip(),),
            )
        return self._all(
            "select b.*, coalesce(s.qty, 0) as putaway_qty from stox_bins b "
            "left join (select bin_id, sum(qty) as qty from stox_putaway group by bin_id) s "
            "on s.bin_id = b.id order by b.branch_code, b.code"
        )

    def save_bin(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        branch = _text(payload.get("branch_code"), 40)
        if not branch:
            raise ValueError("Choose a branch for the bin.")
        code = _text(payload.get("code"), 40).upper()
        if not code:
            raise ValueError("A bin needs a code, for example A-01-3.")
        kind = _text(payload.get("kind"), 20) or "shelf"
        if kind not in BIN_KINDS:
            raise ValueError(f"Bin kind must be one of {', '.join(BIN_KINDS)}.")
        bin_id = _text(payload.get("id"), 40)
        values = {
            "branch_code": branch,
            "code": code,
            "name": _text(payload.get("name"), 120) or None,
            "kind": kind,
            "active": 1 if payload.get("active", True) else 0,
            "updated_at": now(),
        }
        if bin_id:
            current = self._get("stox_bins", bin_id, "bin")
            duplicate = self._one(
                "select id from stox_bins where branch_code = ? and code = ? and id <> ?",
                (branch, code, bin_id),
            )
            if duplicate:
                raise ValueError(f"Bin {code} already exists in {branch}.")
            assignments = ", ".join(f"{key} = ?" for key in values)
            self._write(f"update stox_bins set {assignments} where id = ?",
                        tuple(values.values()) + (bin_id,))
            self.audit(actor, "update", "bin", bin_id, f"{current['branch_code']}/{code}")
            return self._get("stox_bins", bin_id, "bin")
        if self._one("select id from stox_bins where branch_code = ? and code = ?", (branch, code)):
            raise ValueError(f"Bin {code} already exists in {branch}.")
        bin_id = _id()
        self._insert("stox_bins", {"id": bin_id, "created_at": now(), **values})
        self.audit(actor, "create", "bin", bin_id, f"{branch}/{code}")
        return self._get("stox_bins", bin_id, "bin")

    def bin_stock(self, branch: str = "") -> list[dict[str, Any]]:
        where = " where p.branch_code = ?" if branch.strip() else ""
        args = (branch.strip(),) if branch.strip() else ()
        return self._all(
            "select p.branch_code, p.bin_id, b.code as bin_code, p.item_key, "
            "sum(p.qty) as qty from stox_putaway p "
            "left join stox_bins b on b.id = p.bin_id"
            f"{where} group by p.branch_code, p.bin_id, b.code, p.item_key "
            "order by p.branch_code, b.code, p.item_key",
            args,
        )

    # ---------- warehouse: put-away ----------
    def put_away(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        grn_id = _text(payload.get("grn_id"), 40)
        grn = self._get("stox_grns", grn_id, "goods receipt")
        bin_id = _text(payload.get("bin_id"), 40)
        target = self._get("stox_bins", bin_id, "bin")
        if target["branch_code"] != grn["branch_code"]:
            raise ValueError(
                f"Bin {target['code']} belongs to {target['branch_code']}, "
                f"but the receipt is for {grn['branch_code']}."
            )
        if not target["active"]:
            raise ValueError(f"Bin {target['code']} is not active.")
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("A put-away needs at least one line.")
        grn_lines = {row["id"]: row for row in
                     self._all("select * from stox_grn_lines where grn_id = ?", (grn_id,))}
        existing = {
            row["grn_line_id"]: _num(row["qty"])
            for row in self._all(
                "select grn_line_id, sum(qty) as qty from stox_putaway "
                "where grn_id = ? group by grn_line_id", (grn_id,),
            )
        }
        prepared, moved = [], 0.0
        for index, line in enumerate(lines, start=1):
            line_id = _text(line.get("grn_line_id"), 40)
            source = grn_lines.get(line_id)
            if source is None:
                key = _text(line.get("item_key"), 120)
                source = next((row for row in grn_lines.values()
                               if row["item_key"] == key), None)
            if source is None:
                raise ValueError(f"Line {index} does not match a line on this receipt.")
            qty = _number(line.get("qty"), f"Line {index} quantity", 0.0001)
            placed = qty + existing.get(source["id"], 0.0)
            if placed > _num(source["qty_received"]) + EPS:
                raise ValueError(
                    f"Line {index} puts away {placed:g} of {source['item_key']}, "
                    f"but only {_num(source['qty_received']):g} were received."
                )
            prepared.append((source, qty))
            existing[source["id"]] = placed
            moved += qty
        for source, qty in prepared:
            self._insert("stox_putaway", {
                "id": _id(), "grn_id": grn_id, "grn_line_id": source["id"],
                "branch_code": grn["branch_code"], "bin_id": bin_id,
                "item_key": source["item_key"], "qty": qty,
                "created_by": actor, "created_at": now(),
            })
        self.audit(actor, "put_away", "grn", grn_id,
                   f"{grn['grn_number']} to {target['code']}: {moved:g} units")
        return {"ok": True, "grn_id": grn_id, "bin_id": bin_id,
                "bin_code": target["code"], "qty": _round(moved),
                "detail": f"{moved:g} unit(s) placed in bin {target['code']}."}

    def putaway(self, branch: str = "") -> list[dict[str, Any]]:
        where = " where p.branch_code = ?" if branch.strip() else ""
        args = (branch.strip(),) if branch.strip() else ()
        return self._all(
            "select p.*, b.code as bin_code, g.grn_number from stox_putaway p "
            "left join stox_bins b on b.id = p.bin_id "
            "left join stox_grns g on g.id = p.grn_id"
            f"{where} order by p.created_at desc limit 300", args,
        )

    def receipts(self, branch: str = "") -> list[dict[str, Any]]:
        where = " where g.branch_code = ?" if branch.strip() else ""
        args = (branch.strip(),) if branch.strip() else ()
        rows = self._all(
            "select g.id, g.grn_number, g.branch_code, g.received_date, g.supplier_id, "
            "s.name as supplier_name, coalesce(l.qty, 0) as received_qty, "
            "coalesce(l.placed, 0) as placed_qty from stox_grns g "
            "left join stox_suppliers s on s.id = g.supplier_id "
            "left join (select gl.grn_id, sum(gl.qty_received) as qty, "
            "coalesce((select sum(p.qty) from stox_putaway p where p.grn_id = gl.grn_id), 0) as placed "
            "from stox_grn_lines gl group by gl.grn_id) l on l.grn_id = g.id"
            f"{where} order by g.created_at desc limit 200", args,
        )
        if not rows:
            return rows
        lines = self._all(
            "select gl.id as grn_line_id, gl.grn_id, gl.item_key, gl.qty_received, "
            "coalesce(p.qty, 0) as placed from stox_grn_lines gl "
            "left join (select grn_line_id, sum(qty) as qty from stox_putaway "
            "group by grn_line_id) p on p.grn_line_id = gl.id order by gl.item_key"
        )
        grouped: dict[str, list[dict[str, Any]]] = {}
        for line in lines:
            grouped.setdefault(line["grn_id"], []).append({
                "grn_line_id": line["grn_line_id"],
                "item_key": line["item_key"],
                "qty_received": line["qty_received"],
                "placed": line["placed"],
            })
        for row in rows:
            row["items"] = grouped.get(row["id"], [])
        return rows

    # ---------- warehouse: counts ----------
    def _expected(self, bin_id: str, item_key: str) -> float:
        row = self._one(
            "select coalesce(sum(qty), 0) as qty from stox_putaway where bin_id = ? and item_key = ?",
            (bin_id, item_key),
        ) or {}
        return _num(row.get("qty"))

    def create_count(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        bin_id = _text(payload.get("bin_id"), 40)
        target = self._get("stox_bins", bin_id, "bin")
        if not target["active"]:
            raise ValueError(f"Bin {target['code']} is not active.")
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("A count needs at least one counted item.")
        prepared = []
        seen: set[str] = set()
        for index, line in enumerate(lines, start=1):
            item_key = _text(line.get("item_key"), 120)
            if not item_key:
                raise ValueError(f"Line {index} has no item.")
            if item_key in seen:
                raise ValueError(f"Item {item_key} appears twice. Send one line per item.")
            seen.add(item_key)
            counted = _number(line.get("counted_qty"), f"Line {index} counted quantity")
            expected = self._expected(bin_id, item_key)
            prepared.append({
                "id": _id(), "item_key": item_key,
                "expected_qty": expected, "counted_qty": counted,
                "variance": counted - expected,
                "note": _text(line.get("note"), 300) or None,
            })
        count_id = _id()
        number = _text(payload.get("count_number"), 40) or \
            f"CNT-{datetime.now():%Y%m%d}-{count_id[:5].upper()}"
        self._insert("stox_stock_counts", {
            "id": count_id, "count_number": number, "branch_code": target["branch_code"],
            "bin_id": bin_id, "status": "posted",
            "note": _text(payload.get("note"), 500) or None,
            "created_by": actor, "created_at": now(),
        })
        for line in prepared:
            self._insert("stox_count_lines", {"count_id": count_id, **line})
        self.audit(actor, "count", "stock_count", count_id,
                   f"{number} {target['code']} {len(prepared)} line(s)")
        return self.count(count_id)

    def count(self, count_id: str) -> dict[str, Any]:
        header = self._get("stox_stock_counts", count_id, "stock count")
        header["bin"] = self._one("select code, name from stox_bins where id = ?",
                                  (header["bin_id"],)) or {}
        header["lines"] = self._all(
            "select * from stox_count_lines where count_id = ? order by item_key", (count_id,)
        )
        header["variance_lines"] = sum(
            1 for line in header["lines"] if abs(_num(line["variance"])) > EPS
        )
        return header

    def counts(self, branch: str = "", limit: int = 100) -> list[dict[str, Any]]:
        where = " where c.branch_code = ?" if branch.strip() else ""
        args = (branch.strip(),) if branch.strip() else ()
        return self._all(
            "select c.*, b.code as bin_code, "
            "coalesce(l.n, 0) as line_count, coalesce(l.variance_lines, 0) as variance_lines, "
            "coalesce(l.variance, 0) as variance_qty from stox_stock_counts c "
            "left join stox_bins b on b.id = c.bin_id "
            "left join (select count_id, count(*) as n, "
            "sum(case when variance <> 0 then 1 else 0 end) as variance_lines, "
            "sum(variance) as variance from stox_count_lines group by count_id) l "
            "on l.count_id = c.id"
            f"{where} order by c.created_at desc limit {max(1, min(300, int(limit)))}", args,
        )

    # ---------- warehouse: returns to supplier ----------
    def supplier_returns(self, limit: int = 100) -> list[dict[str, Any]]:
        return self._all(
            "select r.*, s.name as supplier_name, g.grn_number, "
            "coalesce(l.qty, 0) as qty, coalesce(l.value, 0) as value from stox_supplier_returns r "
            "left join stox_suppliers s on s.id = r.supplier_id "
            "left join stox_grns g on g.id = r.grn_id "
            "left join (select return_id, sum(qty) as qty, "
            "sum(qty * unit_cost) as value from stox_return_lines group by return_id) l "
            "on l.return_id = r.id "
            f"order by r.created_at desc limit {max(1, min(300, int(limit)))}"
        )

    def create_supplier_return(self, payload: dict[str, Any],
                               actor: str | None = None) -> dict[str, Any]:
        grn_id = _text(payload.get("grn_id"), 40)
        grn = self._get("stox_grns", grn_id, "goods receipt")
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("A return needs at least one line.")
        grn_lines = {row["item_key"]: row for row in
                     self._all("select * from stox_grn_lines where grn_id = ?", (grn_id,))}
        returned = {
            row["item_key"]: _num(row["qty"])
            for row in self._all(
                "select l.item_key, sum(l.qty) as qty from stox_return_lines l "
                "join stox_supplier_returns r on r.id = l.return_id "
                "where r.grn_id = ? group by l.item_key", (grn_id,),
            )
        }
        prepared, value = [], 0.0
        for index, line in enumerate(lines, start=1):
            key = _text(line.get("item_key"), 120)
            source = grn_lines.get(key)
            if source is None:
                raise ValueError(f"Line {index}: item {key or '(none)'} is not on this receipt.")
            qty = _number(line.get("qty"), f"Line {index} quantity", 0.0001)
            available = _num(source["qty_received"]) - returned.get(key, 0.0)
            if qty > available + EPS:
                raise ValueError(
                    f"Line {index} returns {qty:g} of {key}, but only {available:g} "
                    "of the received quantity is left to return."
                )
            cost = _num(line.get("unit_cost"), _num(source["unit_cost"]))
            prepared.append({
                "id": _id(), "item_key": key, "qty": qty, "unit_cost": cost,
                "reason": _text(line.get("reason"), 300) or None,
            })
            returned[key] = returned.get(key, 0.0) + qty
            value += qty * cost
        return_id = _id()
        number = _text(payload.get("return_number"), 40) or \
            f"RET-{datetime.now():%Y%m%d}-{return_id[:5].upper()}"
        returned_on = _day(payload.get("returned_at"))
        self._insert("stox_supplier_returns", {
            "id": return_id, "return_number": number, "supplier_id": grn["supplier_id"],
            "grn_id": grn_id, "branch_code": grn["branch_code"],
            "returned_at": returned_on, "status": "posted",
            "notes": _text(payload.get("notes"), 1000) or None,
            "created_by": actor, "created_at": now(),
        })
        for line in prepared:
            self._insert("stox_return_lines", {"return_id": return_id, **line})
        # Reverse the receipt posting: the stock never entered this branch.
        self._post_ledger(grn["branch_code"], "Stock in transit", value, 0, "return",
                          return_id, number, actor, entry_date=returned_on)
        self._post_ledger(grn["branch_code"], "Goods received", 0, value, "return",
                          return_id, number, actor, entry_date=returned_on)
        self.audit(actor, "return", "supplier_return", return_id, f"{number} {value:g}")
        return {"id": return_id, "return_number": number, "qty": _round(
            sum(line["qty"] for line in prepared)), "value": _round(value)}

    # ---------- people ----------
    def employees(self, status: str = "") -> list[dict[str, Any]]:
        if status.strip():
            return self._list("stox_employees", "status = ?", (status.strip(),),
                              order="full_name")
        return self._list("stox_employees", order="full_name")

    def save_employee(self, payload: dict[str, Any],
                      actor: str | None = None) -> dict[str, Any]:
        full_name = _text(payload.get("full_name"), 160)
        if not full_name:
            raise ValueError("An employee needs a full name.")
        branch = _text(payload.get("branch_code"), 40)
        if not branch:
            raise ValueError("Choose a branch for the employee.")
        number = _text(payload.get("employee_number"), 40) or \
            f"EMP-{full_name.replace(' ', '').upper()[:8]}"
        salary = _number(payload.get("salary") or 0, "Salary")
        status = _text(payload.get("status"), 20) or "active"
        if status not in EMPLOYEE_STATUSES:
            raise ValueError(f"Employee status must be one of {', '.join(EMPLOYEE_STATUSES)}.")
        employee_id = _text(payload.get("id"), 40)
        values = {
            "employee_number": number,
            "full_name": full_name,
            "branch_code": branch,
            "job_title": _text(payload.get("job_title"), 120) or None,
            "department": _text(payload.get("department"), 120) or None,
            "hire_date": _day(payload.get("hire_date")) if payload.get("hire_date") else None,
            "end_date": _day(payload.get("end_date")) if payload.get("end_date") else None,
            "salary": salary,
            "currency": _text(payload.get("currency"), 8) or "AED",
            "status": status,
            "updated_at": now(),
        }
        if employee_id:
            self._get("stox_employees", employee_id, "employee")
            duplicate = self._one(
                "select id from stox_employees where employee_number = ? and id <> ?",
                (number, employee_id),
            )
            if duplicate:
                raise ValueError(f"Employee number {number} is already used.")
            assignments = ", ".join(f"{key} = ?" for key in values)
            self._write(f"update stox_employees set {assignments} where id = ?",
                        tuple(values.values()) + (employee_id,))
            self.audit(actor, "update", "employee", employee_id, full_name)
            return self._get("stox_employees", employee_id, "employee")
        if self._one("select id from stox_employees where employee_number = ?", (number,)):
            raise ValueError(f"Employee number {number} is already used.")
        employee_id = _id()
        self._insert("stox_employees", {"id": employee_id, "created_at": now(), **values})
        self.audit(actor, "create", "employee", employee_id, f"{number} {full_name}")
        return self._get("stox_employees", employee_id, "employee")

    def leave(self, employee_id: str = "", status: str = "") -> list[dict[str, Any]]:
        where, args = [], []
        if employee_id.strip():
            where.append("l.employee_id = ?")
            args.append(employee_id.strip())
        if status.strip():
            where.append("l.status = ?")
            args.append(status.strip())
        clause = f" where {' and '.join(where)}" if where else ""
        return self._all(
            "select l.*, e.full_name, e.employee_number, e.branch_code from stox_leave l "
            "left join stox_employees e on e.id = l.employee_id"
            f"{clause} order by l.start_date desc limit 300", tuple(args),
        )

    def request_leave(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        employee_id = _text(payload.get("employee_id"), 40)
        employee = self._get("stox_employees", employee_id, "employee")
        if employee["status"] != "active":
            raise ValueError(f"{employee['full_name']} is not an active employee.")
        kind = _text(payload.get("kind"), 20) or "annual"
        if kind not in LEAVE_KINDS:
            raise ValueError(f"Leave kind must be one of {', '.join(LEAVE_KINDS)}.")
        start = _day(payload.get("start_date"))
        end = _day(payload.get("end_date"))
        if end < start:
            raise ValueError("The end date is before the start date.")
        first = date.fromisoformat(start)
        last = date.fromisoformat(end)
        days = (last - first).days + 1
        overlap = self._one(
            "select id from stox_leave where employee_id = ? and status <> 'refused' "
            "and start_date <= ? and end_date >= ?", (employee_id, end, start),
        )
        if overlap:
            raise ValueError(f"{employee['full_name']} already has leave on these dates.")
        status = _text(payload.get("status"), 20) or "pending"
        if status not in LEAVE_STATUSES:
            raise ValueError(f"Leave status must be one of {', '.join(LEAVE_STATUSES)}.")
        leave_id = _id()
        self._insert("stox_leave", {
            "id": leave_id, "employee_id": employee_id, "kind": kind,
            "start_date": start, "end_date": end, "days": days, "status": status,
            "note": _text(payload.get("note"), 500) or None, "created_at": now(),
        })
        self.audit(actor, "create", "leave", leave_id, f"{employee['full_name']} {days} day(s)")
        return {"id": leave_id, "days": days, "status": status}

    def set_leave(self, leave_id: str, payload: dict[str, Any],
                  actor: str | None = None) -> dict[str, Any]:
        leave = self._get("stox_leave", leave_id, "leave request")
        status = _text(payload.get("status"), 20)
        if status not in LEAVE_STATUSES:
            raise ValueError(f"Leave status must be one of {', '.join(LEAVE_STATUSES)}.")
        self._write("update stox_leave set status = ? where id = ?", (status, leave_id))
        self.audit(actor, "update", "leave", leave_id,
                   f"{leave['start_date']} to {leave['end_date']} -> {status}")
        return {"ok": True, "status": status}

    # ---------- production ----------
    def boms(self) -> list[dict[str, Any]]:
        rows = self._all(
            "select b.*, coalesce(l.lines, 0) as line_count from stox_boms b "
            "left join (select bom_id, count(*) as lines from stox_bom_lines group by bom_id) l "
            "on l.bom_id = b.id order by b.name"
        )
        for row in rows:
            row["components"] = self._all(
                "select * from stox_bom_lines where bom_id = ? order by component_key",
                (row["id"],),
            )
        return rows

    def save_bom(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        name = _text(payload.get("name"), 160)
        output_key = _text(payload.get("output_key"), 120)
        if not name or not output_key:
            raise ValueError("A bill of materials needs a name and an output item.")
        output_qty = _number(payload.get("output_qty") or 1, "Output quantity", 0.0001)
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("A bill of materials needs at least one component.")
        prepared, seen = [], set()
        for index, line in enumerate(lines, start=1):
            component = _text(line.get("component_key"), 120)
            if not component:
                raise ValueError(f"Line {index} has no component.")
            if component == output_key:
                raise ValueError("A product cannot be a component of itself.")
            if component in seen:
                raise ValueError(f"Component {component} appears twice.")
            seen.add(component)
            prepared.append({
                "id": _id(), "component_key": component,
                "qty": _number(line.get("qty"), f"Line {index} quantity", 0.0001),
            })
        bom_id = _id()
        self._insert("stox_boms", {
            "id": bom_id, "name": name, "output_key": output_key,
            "output_qty": output_qty, "active": 1,
            "created_at": now(), "updated_at": now(),
        })
        for line in prepared:
            self._insert("stox_bom_lines", {"bom_id": bom_id, **line})
        self.audit(actor, "create", "bom", bom_id, f"{name}: {len(prepared)} component(s)")
        return {"id": bom_id, "name": name, "line_count": len(prepared)}

    def production_orders(self, status: str = "") -> list[dict[str, Any]]:
        where = " where o.status = ?" if status.strip() else ""
        args = (status.strip(),) if status.strip() else ()
        return self._all(
            "select o.*, b.name as bom_name from stox_production_orders o "
            "left join stox_boms b on b.id = o.bom_id"
            f"{where} order by o.created_at desc limit 300", args,
        )

    def create_production_order(self, payload: dict[str, Any],
                                actor: str | None = None) -> dict[str, Any]:
        bom_id = _text(payload.get("bom_id"), 40)
        bom = self._get("stox_boms", bom_id, "bill of materials")
        if not bom["active"]:
            raise ValueError(f"{bom['name']} is not active.")
        branch = _text(payload.get("branch_code"), 40)
        if not branch:
            raise ValueError("Choose a branch for the production order.")
        qty = _number(payload.get("qty_planned"), "Planned quantity", 0.0001)
        order_id = _id()
        number = _text(payload.get("order_number"), 40) or \
            f"PRD-{datetime.now():%Y%m%d}-{order_id[:5].upper()}"
        self._insert("stox_production_orders", {
            "id": order_id, "order_number": number, "bom_id": bom_id,
            "output_key": bom["output_key"], "branch_code": branch,
            "qty_planned": qty, "qty_produced": 0, "status": "planned",
            "created_by": actor, "created_at": now(),
        })
        self.audit(actor, "create", "production_order", order_id,
                   f"{number} {bom['name']} x {qty:g}")
        return {"id": order_id, "order_number": number, "qty_planned": qty,
                "components": self._all(
                    "select * from stox_bom_lines where bom_id = ?", (bom_id,))}

    def production(self, order_id: str) -> dict[str, Any]:
        order = self._get("stox_production_orders", order_id, "production order")
        order["bom"] = self._one("select * from stox_boms where id = ?", (order["bom_id"],)) or {}
        order["components"] = self._all(
            "select * from stox_bom_lines where bom_id = ? order by component_key",
            (order["bom_id"],),
        )
        order["usage"] = [
            {**row, "qty": _round(_num(row["qty"]) * _num(order["qty_produced"]) /
                                   max(_num(order["bom"].get("output_qty"), 1), EPS))}
            for row in order["components"]
        ]
        return order

    def complete_production(self, order_id: str, payload: dict[str, Any],
                            actor: str | None = None) -> dict[str, Any]:
        order = self._get("stox_production_orders", order_id, "production order")
        if order["status"] in ("done", "cancelled"):
            raise ValueError(f"Production order {order['order_number']} is {order['status']}.")
        produced = _number(payload.get("qty_produced"), "Produced quantity", 0.0001)
        total = _num(order["qty_produced"]) + produced
        if total > _num(order["qty_planned"]) + EPS:
            raise ValueError(
                f"Produced {total:g}, but the plan is {_num(order['qty_planned']):g}."
            )
        status = "done" if abs(total - _num(order["qty_planned"])) <= EPS else "in_progress"
        self._write(
            "update stox_production_orders set qty_produced = ?, status = ?, "
            "started_at = coalesce(started_at, ?), finished_at = ? where id = ?",
            (total, status, now(), now() if status == "done" else None, order_id),
        )
        self.audit(actor, "produce", "production_order", order_id,
                   f"{order['order_number']} produced {produced:g} ({status})")
        return self.production(order_id)

    def set_production_status(self, order_id: str, payload: dict[str, Any],
                              actor: str | None = None) -> dict[str, Any]:
        order = self._get("stox_production_orders", order_id, "production order")
        status = _text(payload.get("status"), 20)
        if status not in PRODUCTION_STATUSES:
            raise ValueError(f"Production status must be one of {', '.join(PRODUCTION_STATUSES)}.")
        if order["status"] == "done" and status != "done":
            raise ValueError("A done production order cannot go back.")
        self._write("update stox_production_orders set status = ? where id = ?",
                    (status, order_id))
        self.audit(actor, "update", "production_order", order_id, f"-> {status}")
        return self.production(order_id)

    # ---------- assets ----------
    def assets(self, branch: str = "") -> list[dict[str, Any]]:
        where = " where a.branch_code = ?" if branch.strip() else ""
        args = (branch.strip(),) if branch.strip() else ()
        return self._all(
            "select a.*, coalesce(d.posted, 0) as depreciated from stox_assets a "
            "left join (select asset_id, sum(amount) as posted from stox_depreciation "
            "group by asset_id) d on d.asset_id = a.id"
            f"{where} order by a.asset_code", args,
        )

    def save_asset(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        code = _text(payload.get("asset_code"), 40)
        name = _text(payload.get("name"), 160)
        if not code or not name:
            raise ValueError("An asset needs a code and a name.")
        branch = _text(payload.get("branch_code"), 40)
        if not branch:
            raise ValueError("Choose a branch for the asset.")
        cost = _number(payload.get("cost"), "Cost", 0.0001)
        salvage = _number(payload.get("salvage") or 0, "Salvage value")
        if salvage > cost + EPS:
            raise ValueError("The salvage value is more than the cost.")
        life = int(_number(payload.get("life_months") or 60, "Life in months", 1))
        status = _text(payload.get("status"), 20) or "active"
        if status not in ASSET_STATUSES:
            raise ValueError(f"Asset status must be one of {', '.join(ASSET_STATUSES)}.")
        asset_id = _text(payload.get("id"), 40)
        values = {
            "asset_code": code, "name": name, "branch_code": branch,
            "category": _text(payload.get("category"), 80) or None,
            "acquired_on": _day(payload.get("acquired_on")) if payload.get("acquired_on") else None,
            "cost": cost, "salvage": salvage, "life_months": life,
            "status": status, "updated_at": now(),
        }
        if asset_id:
            self._get("stox_assets", asset_id, "asset")
            duplicate = self._one(
                "select id from stox_assets where asset_code = ? and id <> ?", (code, asset_id))
            if duplicate:
                raise ValueError(f"Asset code {code} is already used.")
            assignments = ", ".join(f"{key} = ?" for key in values)
            self._write(f"update stox_assets set {assignments} where id = ?",
                        tuple(values.values()) + (asset_id,))
            self.audit(actor, "update", "asset", asset_id, f"{code} {name}")
            return self._get("stox_assets", asset_id, "asset")
        if self._one("select id from stox_assets where asset_code = ?", (code,)):
            raise ValueError(f"Asset code {code} is already used.")
        asset_id = _id()
        self._insert("stox_assets", {"id": asset_id, "created_at": now(), **values})
        self.audit(actor, "create", "asset", asset_id, f"{code} {name}")
        return self._get("stox_assets", asset_id, "asset")

    def depreciate(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        """Post one month of straight-line depreciation for every active asset."""
        period = _month(payload.get("period"))
        end = _month_end(period)
        if self.period_locked(end):
            raise ValueError(f"The period {period} is locked.")
        rows = self._all("select * from stox_assets where status = 'active'")
        posted, skipped = [], []
        for asset in rows:
            acquired = asset["acquired_on"]
            if not acquired or acquired > end:
                skipped.append({"asset_code": asset["asset_code"],
                                "reason": "Not acquired before this period."})
                continue
            life = int(_num(asset["life_months"], 60) or 60)
            months = (int(period[:4]) - int(acquired[:4])) * 12 + \
                     (int(period[5:]) - int(acquired[5:7]))
            if months <= 0:
                skipped.append({"asset_code": asset["asset_code"],
                                "reason": "The asset needs a full month in use."})
                continue
            base = _num(asset["cost"]) - _num(asset["salvage"])
            monthly = _round(base / life)
            charged = min(_round(monthly * min(months, life)), _round(base * min(months, life) / life))
            done = self._one(
                "select amount from stox_depreciation where asset_id = ? and period = ?",
                (asset["id"], period),
            )
            if done:
                skipped.append({"asset_code": asset["asset_code"],
                                "reason": "This period is already posted."})
                continue
            already = self._one(
                "select coalesce(sum(amount), 0) as total from stox_depreciation where asset_id = ?",
                (asset["id"],),
            ) or {}
            amount = _round(charged - _num(already.get("total")))
            if amount <= EPS:
                skipped.append({"asset_code": asset["asset_code"],
                                "reason": "The asset is fully depreciated."})
                continue
            self._insert("stox_depreciation", {
                "id": _id(), "asset_id": asset["id"], "period": period,
                "amount": amount, "posted_at": now(),
            })
            self._post_ledger(asset["branch_code"], "Depreciation expense", amount, 0,
                              "depreciation", asset["id"], period, actor, entry_date=end)
            self._post_ledger(asset["branch_code"], "Accumulated depreciation", 0, amount,
                              "depreciation", asset["id"], period, actor, entry_date=end)
            posted.append({"asset_code": asset["asset_code"], "amount": amount})
        if posted:
            self.audit(actor, "depreciate", "period", period,
                       f"{len(posted)} asset(s), {sum(row['amount'] for row in posted):g}")
        return {"period": period, "posted": posted, "skipped": skipped,
                "total": _round(sum(row["amount"] for row in posted))}

    def depreciation(self, period: str = "") -> list[dict[str, Any]]:
        where = " where d.period = ?" if period.strip() else ""
        args = (period.strip(),) if period.strip() else ()
        return self._all(
            "select d.*, a.asset_code, a.name from stox_depreciation d "
            "left join stox_assets a on a.id = d.asset_id"
            f"{where} order by d.period desc, a.asset_code limit 300", args,
        )

    # ---------- CRM ----------
    def customers(self, q: str = "") -> list[dict[str, Any]]:
        if q.strip():
            like = f"%{q.strip()}%"
            return self._all(
                "select * from stox_customers where name like ? or code like ? or phone like ? "
                "order by name", (like, like, like),
            )
        return self._all("select * from stox_customers order by name")

    def save_customer(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        name = _text(payload.get("name"), 160)
        if not name:
            raise ValueError("A customer needs a name.")
        branch = _text(payload.get("branch_code"), 40)
        if not branch:
            raise ValueError("Choose a branch for the customer.")
        customer_id = _text(payload.get("id"), 40)
        code = _text(payload.get("code"), 40).upper() or \
            re.sub(r"[^A-Z0-9]+", "-", name.upper())[:24]
        values = {
            "code": code, "name": name,
            "phone": _text(payload.get("phone"), 60) or None,
            "email": _text(payload.get("email"), 200) or None,
            "branch_code": branch,
            "terms_days": int(_num(payload.get("terms_days"), 0)),
            "active": 1 if payload.get("active", True) else 0,
            "updated_at": now(),
        }
        if customer_id:
            self._get("stox_customers", customer_id, "customer")
            duplicate = self._one(
                "select id from stox_customers where code = ? and id <> ?", (code, customer_id))
            if duplicate:
                raise ValueError(f"Customer code {code} is already used.")
            assignments = ", ".join(f"{key} = ?" for key in values)
            self._write(f"update stox_customers set {assignments} where id = ?",
                        tuple(values.values()) + (customer_id,))
            self.audit(actor, "update", "customer", customer_id, name)
            return self._get("stox_customers", customer_id, "customer")
        if self._one("select id from stox_customers where code = ?", (code,)):
            raise ValueError(f"Customer code {code} is already used.")
        customer_id = _id()
        self._insert("stox_customers", {"id": customer_id, "created_at": now(), **values})
        self.audit(actor, "create", "customer", customer_id, f"{code} {name}")
        return self._get("stox_customers", customer_id, "customer")

    def activities(self, customer_id: str = "", limit: int = 200) -> list[dict[str, Any]]:
        where = " where a.customer_id = ?" if customer_id.strip() else ""
        args = (customer_id.strip(),) if customer_id.strip() else ()
        return self._all(
            "select a.*, c.name as customer_name from stox_crm_activities a "
            "left join stox_customers c on c.id = a.customer_id"
            f"{where} order by a.at desc limit {max(1, min(500, int(limit)))}", args,
        )

    def log_activity(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        customer_id = _text(payload.get("customer_id"), 40)
        customer = self._get("stox_customers", customer_id, "customer")
        kind = _text(payload.get("kind"), 20) or "note"
        if kind not in CRM_KINDS:
            raise ValueError(f"Activity kind must be one of {', '.join(CRM_KINDS)}.")
        subject = _text(payload.get("subject"), 200)
        if not subject:
            raise ValueError("Write a short subject for the activity.")
        at = str(payload.get("at") or "").strip() or now()
        if len(at) < 10:
            raise ValueError("The activity time must be a full date and time.")
        activity_id = _id()
        self._insert("stox_crm_activities", {
            "id": activity_id, "customer_id": customer_id, "kind": kind,
            "at": at, "subject": subject,
            "body": _text(payload.get("body"), 2000) or None,
            "actor": actor, "created_at": now(),
        })
        self.audit(actor, "create", "crm_activity", activity_id,
                   f"{customer['name']}: {subject}")
        return {"id": activity_id, "kind": kind, "subject": subject}
