"""
erp.py — procurement, three-way match, finance and users.

This module adds the business processes that sit after intake: a supplier and
purchase-order ledger, goods receipt (GRN), supplier invoices, the three-way
match, payments, double-entry ledger lines and local user accounts.

Every number comes from a table. When a table is missing the caller gets the
exact table name, and the screen shows a red warning. No value is invented.

SQL notes
---------
Only statements that run on both PostgreSQL and SQLite are used, the same rule
as the mesh engine. Placeholders are written with `?` and translated to `%s`
for PostgreSQL. Timestamps are ISO text. The engine can therefore be tested on
SQLite and used on Supabase without a second code path.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from . import access

TABLES = (
    "stox_suppliers",
    "stox_purchase_orders",
    "stox_po_lines",
    "stox_grns",
    "stox_grn_lines",
    "stox_supplier_invoices",
    "stox_invoice_lines",
    "stox_match_results",
    "stox_payments",
    "stox_ledger",
    "stox_users",
    "stox_sessions",
    "stox_audit",
)

ROLES = ("admin", "manager", "cashier", "viewer")
PO_STATUSES = (
    "draft",
    "submitted",
    "approved",
    "partially_received",
    "received",
    "cancelled",
)
PAYMENT_METHODS = ("bank", "cash", "card", "cheque")

# The factory chart. A posting may always use one of these names. A custom
# account must first be added to `stox_accounts`.
FACTORY_ACCOUNTS = (
    ("1010", "Bank", "asset"),
    ("1200", "Accounts receivable", "asset"),
    ("1300", "Stock in transit", "asset"),
    ("1400", "Tax recoverable", "asset"),
    ("1500", "Raw materials", "asset"),
    ("1510", "Work in progress", "asset"),
    ("1590", "Accumulated depreciation", "asset"),
    ("2000", "Accounts payable", "liability"),
    ("3000", "Opening equity", "equity"),
    ("4000", "Sales", "income"),
    ("5000", "Purchases", "expense"),
    ("5010", "Goods received", "expense"),
    ("6000", "Salaries", "expense"),
    ("6200", "Depreciation expense", "expense"),
    ("6900", "Other expense", "expense"),
)
FACTORY_NAMES = tuple(name for _, name, _ in FACTORY_ACCOUNTS)

SESSION_HOURS = 12
MIN_PASSWORD = 8
MAX_LINES = 500
EPS = 0.0001


def now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _id() -> str:
    return secrets.token_hex(8)


def _num(value: Any, default: float = 0.0) -> float:
    if value is None or value == "":
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _round(value: Any, places: int = 4) -> float:
    return round(_num(value), places)


def _clean(value: Any) -> Any:
    """Decimals and dates become JSON-safe values."""
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {key: _clean(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clean(item) for item in value]
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def _text(value: Any, limit: int = 500) -> str:
    return str(value or "").strip()[:limit]


def _day(value: Any) -> str | None:
    text = _text(value, 10)
    if not text:
        return datetime.now(timezone.utc).date().isoformat()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    raise ValueError("Dates must use YYYY-MM-DD.")


def _number(value: Any, name: str, minimum: float = 0.0) -> float:
    number = _num(value, float("nan"))
    if number != number:
        raise ValueError(f"{name} must be a number.")
    if number < minimum:
        raise ValueError(f"{name} must be {minimum} or more.")
    return number


class ERP:
    """One connection per call, like Intel. PostgreSQL in production."""

    def __init__(self, uri: str, timeout: int = 12):
        self.uri = uri
        self.timeout = timeout

    # ---------- connection ----------
    def _connect(self):
        if self.uri.startswith("sqlite://"):
            connection = sqlite3.connect(self.uri.replace("sqlite://", "", 1))
            connection.row_factory = sqlite3.Row
            return connection
        import psycopg
        from psycopg.rows import dict_row

        return psycopg.connect(self.uri, connect_timeout=self.timeout, row_factory=dict_row)

    def _all(self, sql: str, args: tuple = ()) -> list[dict[str, Any]]:
        conn = self._connect()
        try:
            if isinstance(conn, sqlite3.Connection):
                rows = conn.execute(sql, args).fetchall()
                return [_clean(dict(row)) for row in rows]
            with conn.cursor() as cur:
                cur.execute(sql.replace("?", "%s"), args)
                return [_clean(dict(row)) for row in cur.fetchall()]
        finally:
            conn.close()

    def _one(self, sql: str, args: tuple = ()) -> dict[str, Any] | None:
        rows = self._all(sql, args)
        return rows[0] if rows else None

    def _write(self, sql: str, args: tuple = ()) -> None:
        conn = self._connect()
        try:
            if isinstance(conn, sqlite3.Connection):
                conn.execute(sql, args)
                conn.commit()
                return
            with conn.cursor() as cur:
                cur.execute(sql.replace("?", "%s"), args)
            conn.commit()
        finally:
            conn.close()

    def _insert(self, table: str, row: dict[str, Any]) -> None:
        columns = ", ".join(row)
        marks = ", ".join("?" for _ in row)
        self._write(f"insert into {table} ({columns}) values ({marks})", tuple(row.values()))

    # ---------- schema ----------
    def present(self) -> dict[str, bool]:
        """Which tables exist, in one round trip."""
        conn = self._connect()
        try:
            if isinstance(conn, sqlite3.Connection):
                marks = ", ".join("?" for _ in TABLES)
                rows = conn.execute(
                    f"select name from sqlite_master where type = 'table' and name in ({marks})",
                    TABLES,
                ).fetchall()
                found = {row[0] for row in rows}
            else:
                with conn.cursor() as cur:
                    cur.execute(
                        "select table_name from information_schema.tables "
                        "where table_schema = 'public' and table_name = any(%s)",
                        (list(TABLES),),
                    )
                    found = {row["table_name"] for row in cur.fetchall()}
            return {table: table in found for table in TABLES}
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
                "detail": (
                    "The Supabase project is missing: " + ", ".join(missing) +
                    ". Apply the Stox migration on the System health screen."
                ),
                "counts": {},
            }
        # One connection and one statement: the pooler adds a round trip to
        # every query, and a screen must not wait on thirteen of them.
        counts: dict[str, int] = {}
        conn = self._connect()
        try:
            if isinstance(conn, sqlite3.Connection):
                for table in TABLES:
                    row = conn.execute(f"select count(*) from {table}").fetchone()
                    counts[table] = int(row[0] if row else 0)
            else:
                columns = ", ".join(
                    f"(select count(*) from {table}) as {table}" for table in TABLES
                )
                with conn.cursor() as cur:
                    cur.execute(f"select {columns}")
                    row = cur.fetchone() or {}
                    counts = {table: int(row.get(table) or 0) for table in TABLES}
        finally:
            conn.close()
        if counts["stox_users"] == 0:
            detail = "No user account exists. Create the first administrator on this screen."
        elif counts["stox_suppliers"] == 0:
            detail = "No supplier is saved. Add a supplier before you raise a purchase order."
        else:
            detail = ""
        return {
            "ok": True,
            "schema_ready": True,
            "tables": present,
            "counts": counts,
            "detail": detail,
        }

    def audit(self, actor: str | None, action: str, entity: str,
              entity_id: str | None, detail: str = "") -> None:
        self._insert("stox_audit", {
            "id": _id(),
            "at": now(),
            "actor": actor or "system",
            "action": action,
            "entity": entity,
            "entity_id": entity_id,
            "detail": detail[:1000],
        })

    # ---------- suppliers ----------
    def suppliers(self, q: str = "") -> list[dict[str, Any]]:
        if q.strip():
            like = f"%{q.strip()}%"
            return self._all(
                "select * from stox_suppliers where name like ? or code like ? "
                "order by name", (like, like),
            )
        return self._all("select * from stox_suppliers order by name")

    def save_supplier(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        name = _text(payload.get("name"), 200)
        if not name:
            raise ValueError("A supplier needs a name.")
        supplier_id = _text(payload.get("id"), 40)
        code = _text(payload.get("code"), 40) or re.sub(r"[^A-Z0-9]+", "-", name.upper())[:24]
        values = {
            "code": code,
            "name": name,
            "contact_name": _text(payload.get("contact_name"), 120) or None,
            "email": _text(payload.get("email"), 200) or None,
            "phone": _text(payload.get("phone"), 60) or None,
            "terms_days": int(_num(payload.get("terms_days"), 30)),
            "lead_time_days": int(_num(payload.get("lead_time_days"), 0)),
            "active": 1 if payload.get("active", True) else 0,
            "updated_at": now(),
        }
        if values["terms_days"] < 0 or values["lead_time_days"] < 0:
            raise ValueError("Terms and lead time cannot be negative.")
        if supplier_id:
            current = self._one("select id from stox_suppliers where id = ?", (supplier_id,))
            if not current:
                raise ValueError("That supplier does not exist.")
            assignments = ", ".join(f"{key} = ?" for key in values)
            self._write(
                f"update stox_suppliers set {assignments} where id = ?",
                tuple(values.values()) + (supplier_id,),
            )
            self.audit(actor, "update", "supplier", supplier_id, name)
        else:
            supplier_id = _id()
            duplicate = self._one("select id from stox_suppliers where code = ?", (code,))
            if duplicate:
                raise ValueError(f"Supplier code {code} is already used.")
            self._insert("stox_suppliers", {
                "id": supplier_id,
                "created_at": now(),
                **values,
            })
            self.audit(actor, "create", "supplier", supplier_id, name)
        return self._one("select * from stox_suppliers where id = ?", (supplier_id,)) or {}

    # ---------- purchase orders ----------
    def orders(self, status: str = "", q: str = "", limit: int = 200) -> dict[str, Any]:
        where, args = [], []
        if status.strip():
            where.append("o.status = ?")
            args.append(status.strip())
        if q.strip():
            like = f"%{q.strip()}%"
            where.append("(o.po_number like ? or s.name like ? or o.branch_code like ?)")
            args.extend([like, like, like])
        clause = f"where {' and '.join(where)}" if where else ""
        rows = self._all(
            "select o.*, s.name as supplier_name, "
            "(select count(*) from stox_po_lines l where l.po_id = o.id) as line_count "
            f"from stox_purchase_orders o left join stox_suppliers s on s.id = o.supplier_id "
            f"{clause} order by o.created_at desc limit {max(1, min(500, int(limit)))}",
            tuple(args),
        )
        totals = self._one(
            "select count(*) as n, coalesce(sum(total_value), 0) as value, "
            "coalesce(sum(total_qty), 0) as qty from stox_purchase_orders"
        ) or {}
        return {"rows": rows, "total": int(totals.get("n") or 0),
                "value": _round(totals.get("value")), "qty": _round(totals.get("qty"))}

    def order(self, po_id: str) -> dict[str, Any]:
        order = self._one(
            "select o.*, s.name as supplier_name, s.code as supplier_code, "
            "s.terms_days, s.lead_time_days from stox_purchase_orders o "
            "left join stox_suppliers s on s.id = o.supplier_id where o.id = ?", (po_id,),
        )
        if not order:
            raise ValueError("That purchase order does not exist.")
        order["lines"] = self._all(
            "select * from stox_po_lines where po_id = ? order by item_key", (po_id,)
        )
        order["grns"] = self._all(
            "select * from stox_grns where po_id = ? order by created_at", (po_id,)
        )
        order["invoices"] = self._all(
            "select * from stox_supplier_invoices where po_id = ? order by created_at", (po_id,)
        )
        order["match"] = self.matches(po_id)
        return order

    def create_order(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        supplier_id = _text(payload.get("supplier_id"), 40)
        if not supplier_id:
            raise ValueError("Choose a supplier.")
        supplier = self._one("select * from stox_suppliers where id = ? and active = 1", (supplier_id,))
        if not supplier:
            raise ValueError("That supplier does not exist or is not active.")
        branch = _text(payload.get("branch_code"), 40)
        if not branch:
            raise ValueError("Choose a branch.")
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("A purchase order needs at least one line.")
        if len(lines) > MAX_LINES:
            raise ValueError(f"Send at most {MAX_LINES} lines.")
        prepared, total_qty, total_value = [], 0.0, 0.0
        for index, line in enumerate(lines, start=1):
            item_key = _text(line.get("item_key"), 120)
            if not item_key:
                raise ValueError(f"Line {index} has no item.")
            qty = _number(line.get("qty"), f"Line {index} quantity", 0.0001)
            cost = _number(line.get("unit_cost"), f"Line {index} unit cost")
            line_total = qty * cost
            prepared.append({
                "id": _id(),
                "item_key": item_key,
                "item_title": _text(line.get("item_title"), 300) or None,
                "barcode": _text(line.get("barcode"), 80) or None,
                "qty": qty,
                "unit_cost": cost,
                "line_total": line_total,
            })
            total_qty += qty
            total_value += line_total
        po_id = _id()
        po_number = _text(payload.get("po_number"), 40) or f"PO-{datetime.now():%Y%m%d}-{po_id[:5].upper()}"
        status = _text(payload.get("status"), 20) or "draft"
        if status not in ("draft", "submitted"):
            raise ValueError("A new purchase order is draft or submitted.")
        self._insert("stox_purchase_orders", {
            "id": po_id,
            "po_number": po_number,
            "branch_code": branch,
            "supplier_id": supplier_id,
            "status": status,
            "order_date": _day(payload.get("order_date")),
            "expected_date": _day(payload.get("expected_date")) if payload.get("expected_date") else None,
            "currency": _text(payload.get("currency"), 8) or "AED",
            "notes": _text(payload.get("notes"), 1000) or None,
            "created_by": actor or _text(payload.get("created_by"), 120) or None,
            "total_qty": total_qty,
            "total_value": total_value,
            "created_at": now(),
            "updated_at": now(),
        })
        for line in prepared:
            self._insert("stox_po_lines", {"po_id": po_id, **line})
        self.audit(actor, "create", "purchase_order", po_id, f"{po_number} {total_qty} units")
        return self.order(po_id)

    def set_order_status(self, po_id: str, status: str,
                         actor: str | None = None) -> dict[str, Any]:
        status = _text(status, 30)
        if status not in PO_STATUSES:
            raise ValueError(f"Unknown purchase-order status: {status}.")
        order = self._one("select * from stox_purchase_orders where id = ?", (po_id,))
        if not order:
            raise ValueError("That purchase order does not exist.")
        if order["status"] in ("cancelled", "received") and status != order["status"]:
            raise ValueError(f"A {order['status']} order cannot change.")
        if status == "cancelled" and order["status"] == "received":
            raise ValueError("A received order cannot be cancelled.")
        if status == "approved" and order["status"] not in ("submitted", "approved"):
            raise ValueError("Only a submitted order can be approved.")
        fields = ["status = ?", "updated_at = ?"]
        args: list[Any] = [status, now()]
        if status == "approved":
            fields += ["approved_by = ?", "approved_at = ?"]
            args += [actor, now()]
        self._write(
            f"update stox_purchase_orders set {', '.join(fields)} where id = ?",
            tuple(args) + (po_id,),
        )
        self.audit(actor, status, "purchase_order", po_id, order["po_number"])
        return self.order(po_id)

    # ---------- goods receipt ----------
    def create_grn(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        po_id = _text(payload.get("po_id"), 40)
        order = self._one("select * from stox_purchase_orders where id = ?", (po_id,))
        if not order:
            raise ValueError("That purchase order does not exist.")
        if order["status"] not in ("approved", "partially_received"):
            raise ValueError("Goods can be received only against an approved purchase order.")
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("A GRN needs at least one line.")
        po_lines = {row["id"]: row for row in
                    self._all("select * from stox_po_lines where po_id = ?", (po_id,))}
        prepared = []
        for index, line in enumerate(lines, start=1):
            line_id = _text(line.get("po_line_id"), 40)
            po_line = po_lines.get(line_id)
            if po_line is None:
                item_key = _text(line.get("item_key"), 120)
                po_line = next((row for row in po_lines.values()
                                if row["item_key"] == item_key), None)
            if po_line is None:
                raise ValueError(f"Line {index} does not match a line on this order.")
            qty = _number(line.get("qty_received"), f"Line {index} received quantity", 0.0001)
            prepared.append({
                "id": _id(),
                "po_line_id": po_line["id"],
                "item_key": po_line["item_key"],
                "qty_received": qty,
                "unit_cost": _num(line.get("unit_cost"), po_line["unit_cost"]),
                "batch": _text(line.get("batch"), 80) or None,
                "expiry": _day(line["expiry"]) if line.get("expiry") else None,
            })
        grn_id = _id()
        grn_number = _text(payload.get("grn_number"), 40) or f"GRN-{datetime.now():%Y%m%d}-{grn_id[:5].upper()}"
        self._insert("stox_grns", {
            "id": grn_id,
            "grn_number": grn_number,
            "po_id": po_id,
            "branch_code": order["branch_code"],
            "supplier_id": order["supplier_id"],
            "received_date": _day(payload.get("received_date")),
            "status": "received",
            "notes": _text(payload.get("notes"), 1000) or None,
            "created_by": actor,
            "created_at": now(),
        })
        for line in prepared:
            self._insert("stox_grn_lines", {"grn_id": grn_id, **line})
            self._write(
                "update stox_po_lines set received_qty = received_qty + ? where id = ?",
                (line["qty_received"], line["po_line_id"]),
            )
        # A single ledger fact per receipt is enough for stock value review.
        value = sum(line["qty_received"] * line["unit_cost"] for line in prepared)
        self._post_ledger(order["branch_code"], "Goods received", value, 0,
                          "grn", grn_id, grn_number, actor)
        self._post_ledger(order["branch_code"], "Stock in transit", 0, value,
                          "grn", grn_id, grn_number, actor)
        self._refresh_receipt_state(po_id)
        self.audit(actor, "receive", "grn", grn_id, f"{grn_number} {len(prepared)} line(s)")
        return self.order(po_id)

    def _refresh_receipt_state(self, po_id: str) -> None:
        lines = self._all("select qty, received_qty from stox_po_lines where po_id = ?", (po_id,))
        ordered = sum(_num(row["qty"]) for row in lines)
        received = sum(_num(row["received_qty"]) for row in lines)
        status = "received" if ordered > 0 and received + EPS >= ordered else "partially_received"
        self._write(
            "update stox_purchase_orders set status = ?, updated_at = ? where id = ?",
            (status, now(), po_id),
        )

    # ---------- invoices ----------
    def invoices(self, status: str = "", q: str = "", limit: int = 200) -> dict[str, Any]:
        where, args = [], []
        if status.strip():
            where.append("i.status = ?")
            args.append(status.strip())
        if q.strip():
            like = f"%{q.strip()}%"
            where.append("(i.invoice_number like ? or s.name like ? or i.branch_code like ?)")
            args.extend([like, like, like])
        clause = f"where {' and '.join(where)}" if where else ""
        rows = self._all(
            "select i.*, s.name as supplier_name, o.po_number, "
            "coalesce((select sum(p.amount) from stox_payments p where p.invoice_id = i.id), 0) as paid "
            f"from stox_supplier_invoices i left join stox_suppliers s on s.id = i.supplier_id "
            f"left join stox_purchase_orders o on o.id = i.po_id {clause} "
            f"order by i.created_at desc limit {max(1, min(500, int(limit)))}",
            tuple(args),
        )
        for row in rows:
            row["balance"] = _round(_num(row["total"]) - _num(row["paid"]))
        return {"rows": rows, "total": len(rows)}

    def create_invoice(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        invoice_number = _text(payload.get("invoice_number"), 80)
        if not invoice_number:
            raise ValueError("A supplier invoice needs its number.")
        supplier_id = _text(payload.get("supplier_id"), 40)
        if not supplier_id:
            raise ValueError("Choose a supplier.")
        po_id = _text(payload.get("po_id"), 40) or None
        order = None
        if po_id:
            order = self._one("select * from stox_purchase_orders where id = ?", (po_id,))
            if not order:
                raise ValueError("That purchase order does not exist.")
        branch = _text(payload.get("branch_code"), 40) or (order or {}).get("branch_code", "")
        if not branch:
            raise ValueError("Choose a branch.")
        lines = payload.get("lines") or []
        if not isinstance(lines, list) or not lines:
            raise ValueError("An invoice needs at least one line.")
        prepared, subtotal = [], 0.0
        for index, line in enumerate(lines, start=1):
            item_key = _text(line.get("item_key"), 120)
            if not item_key:
                raise ValueError(f"Line {index} has no item.")
            qty = _number(line.get("qty"), f"Line {index} quantity", 0.0001)
            cost = _number(line.get("unit_cost"), f"Line {index} unit cost")
            total = qty * cost
            prepared.append({"id": _id(), "item_key": item_key, "qty": qty,
                             "unit_cost": cost, "line_total": total})
            subtotal += total
        tax = _number(payload.get("tax") or 0, "Tax")
        invoice_id = _id()
        if self._one("select id from stox_supplier_invoices where invoice_number = ?", (invoice_number,)):
            raise ValueError(f"Invoice {invoice_number} is already saved.")
        self._insert("stox_supplier_invoices", {
            "id": invoice_id,
            "invoice_number": invoice_number,
            "supplier_id": supplier_id,
            "po_id": po_id,
            "branch_code": branch,
            "invoice_date": _day(payload.get("invoice_date")),
            "due_date": _day(payload.get("due_date")) if payload.get("due_date") else None,
            "subtotal": subtotal,
            "tax": tax,
            "total": subtotal + tax,
            "status": "open",
            "created_by": actor,
            "created_at": now(),
        })
        for line in prepared:
            self._insert("stox_invoice_lines", {"invoice_id": invoice_id, **line})
        self._post_ledger(branch, "Purchases", subtotal, 0, "invoice", invoice_id,
                          invoice_number, actor)
        self._post_ledger(branch, "Accounts payable", 0, subtotal + tax, "invoice",
                          invoice_id, invoice_number, actor)
        self._post_ledger(branch, "Tax recoverable", tax, 0, "invoice", invoice_id,
                          invoice_number, actor)
        self.audit(actor, "create", "invoice", invoice_id, invoice_number)
        return {"id": invoice_id, "invoice_number": invoice_number,
                "subtotal": _round(subtotal), "tax": _round(tax),
                "total": _round(subtotal + tax)}

    # ---------- three-way match ----------
    def match(self, po_id: str, actor: str | None = None) -> dict[str, Any]:
        order = self._one("select * from stox_purchase_orders where id = ?", (po_id,))
        if not order:
            raise ValueError("That purchase order does not exist.")
        po_lines = self._all("select * from stox_po_lines where po_id = ?", (po_id,))
        receipts = self._all(
            "select g.po_id, l.item_key, sum(l.qty_received) as qty, "
            "max(l.unit_cost) as cost from stox_grn_lines l "
            "join stox_grns g on g.id = l.grn_id where g.po_id = ? group by g.po_id, l.item_key",
            (po_id,),
        )
        invoiced = self._all(
            "select i.po_id, l.item_key, sum(l.qty) as qty, "
            "case when sum(l.qty) > 0 then sum(l.line_total) / sum(l.qty) else 0 end as cost "
            "from stox_invoice_lines l join stox_supplier_invoices i on i.id = l.invoice_id "
            "where i.po_id = ? group by i.po_id, l.item_key", (po_id,),
        )
        received = {row["item_key"]: row for row in receipts}
        billed = {row["item_key"]: row for row in invoiced}
        invoice_ids = [row["id"] for row in self._all(
            "select id from stox_supplier_invoices where po_id = ?", (po_id,))]
        check_time = now()
        self._write("delete from stox_match_results where po_id = ?", (po_id,))
        summary = {"lines": 0, "matched": 0, "variance": 0, "incomplete": 0,
                   "value": 0.0, "price_variance": 0.0, "qty_variance": 0.0}
        results = []
        for line in po_lines:
            key = line["item_key"]
            receipts_row, invoice_row = received.get(key), billed.get(key)
            ordered_qty = _num(line["qty"])
            received_qty = _num((receipts_row or {}).get("qty"))
            invoiced_qty = _num((invoice_row or {}).get("qty"))
            po_cost = _num(line["unit_cost"])
            invoice_cost = _num((invoice_row or {}).get("cost"), po_cost)
            issues = []
            if receipts_row is None:
                issues.append("No GRN received")
            if invoice_row is None:
                issues.append("No supplier invoice")
            if abs(received_qty - ordered_qty) > EPS:
                issues.append(f"Received {received_qty:g} of {ordered_qty:g}")
            if invoice_row is not None and abs(invoiced_qty - received_qty) > EPS:
                issues.append(f"Invoiced {invoiced_qty:g}, received {received_qty:g}")
            if abs(invoice_cost - po_cost) > EPS:
                issues.append(f"Invoice cost {invoice_cost:g} vs order {po_cost:g}")
            status = ("incomplete" if receipts_row is None or invoice_row is None
                      else "variance" if issues else "matched")
            qty_gap = received_qty - ordered_qty
            price_gap = (invoice_cost - po_cost) * invoiced_qty
            result = {
                "id": _id(),
                "po_id": po_id,
                "invoice_id": invoice_ids[0] if invoice_ids else None,
                "grn_id": None,
                "item_key": key,
                "check_type": "three_way",
                "status": status,
                "ordered_qty": ordered_qty,
                "received_qty": received_qty,
                "invoiced_qty": invoiced_qty,
                "po_cost": po_cost,
                "invoice_cost": invoice_cost,
                "amount": price_gap,
                "detail": "; ".join(issues) or "Order, receipt and invoice agree.",
                "created_at": check_time,
            }
            self._insert("stox_match_results", result)
            summary["lines"] += 1
            summary[status] += 1
            summary["value"] += price_gap
            if status == "variance":
                summary["price_variance"] += price_gap
                summary["qty_variance"] += qty_gap
            results.append(result)
        self.audit(actor, "match", "purchase_order", po_id,
                   f"{summary['matched']} matched, {summary['variance']} variance, "
                   f"{summary['incomplete']} incomplete")
        return {
            "po_id": po_id,
            "po_number": order["po_number"],
            "status": order["status"],
            "summary": {key: _round(value) if key in ("value", "price_variance", "qty_variance")
                        else value for key, value in summary.items()},
            "rows": results,
        }

    def matches(self, po_id: str = "") -> list[dict[str, Any]]:
        if po_id:
            return self._all(
                "select * from stox_match_results where po_id = ? "
                "order by case status when 'variance' then 1 when 'incomplete' then 2 else 3 end",
                (po_id,),
            )
        return self._all(
            "select * from stox_match_results "
            "order by case status when 'variance' then 1 when 'incomplete' then 2 else 3 end, created_at desc "
            "limit 500"
        )

    # ---------- payments and ledger ----------
    def period_locked(self, day: str) -> str | None:
        """The locked period that contains this day, or None.

        A database without `stox_periods` (a node on the older schema) is
        treated as open, so this check never breaks an existing node.
        """
        month = (day or "")[:7]
        if not re.fullmatch(r"\d{4}-\d{2}", month):
            return None
        try:
            row = self._one("select status from stox_periods where period = ?", (month,))
        except Exception:  # noqa: BLE001 - missing table means no period lock exists
            return None
        return month if row and row.get("status") == "locked" else None

    def _account_allowed(self, name: str) -> bool:
        if name in FACTORY_NAMES:
            return True
        try:
            row = self._one("select id from stox_accounts where name = ? and active = 1", (name,))
        except Exception:  # noqa: BLE001 - older node without a chart
            return True
        # An empty chart means the node has not adopted the chart yet.
        try:
            any_account = self._one("select id from stox_accounts limit 1")
        except Exception:  # noqa: BLE001
            return True
        return bool(row) or not any_account

    def _post_ledger(self, branch: str, account: str, debit: float, credit: float,
                     document_type: str, document_id: str, memo: str,
                     actor: str | None = None, entry_date: str | None = None) -> None:
        day = entry_date or datetime.now(timezone.utc).date().isoformat()
        locked = self.period_locked(day)
        if locked:
            raise ValueError(f"The period {locked} is locked. Choose an open period.")
        if not self._account_allowed(account):
            raise ValueError(
                f"Account {account} is not in the chart of accounts. Add it on the Finance screen."
            )
        self._insert("stox_ledger", {
            "id": _id(),
            "entry_date": day,
            "branch_code": branch,
            "account": account,
            "debit": debit,
            "credit": credit,
            "document_type": document_type,
            "document_id": document_id,
            "memo": memo,
            "created_at": now(),
        })

    def create_payment(self, payload: dict[str, Any], actor: str | None = None) -> dict[str, Any]:
        invoice_id = _text(payload.get("invoice_id"), 40)
        invoice = self._one("select * from stox_supplier_invoices where id = ?", (invoice_id,))
        supplier_id = _text(payload.get("supplier_id"), 40) or (invoice or {}).get("supplier_id", "")
        branch = _text(payload.get("branch_code"), 40) or (invoice or {}).get("branch_code", "")
        amount = _number(payload.get("amount"), "Payment amount", 0.0001)
        method = _text(payload.get("method"), 20) or "bank"
        if method not in PAYMENT_METHODS:
            raise ValueError(f"Payment method must be one of {', '.join(PAYMENT_METHODS)}.")
        if not supplier_id or not branch:
            raise ValueError("A payment needs a supplier and a branch.")
        paid = 0.0
        if invoice:
            paid_row = self._one(
                "select coalesce(sum(amount), 0) as paid from stox_payments where invoice_id = ?",
                (invoice_id,),
            ) or {}
            paid = _num(paid_row.get("paid"))
            balance = _num(invoice["total"]) - paid
            if amount > balance + EPS:
                raise ValueError(f"The payment is more than the open balance ({balance:g}).")
        payment_id = _id()
        payment_number = _text(payload.get("payment_number"), 40) or f"PAY-{datetime.now():%Y%m%d}-{payment_id[:5].upper()}"
        self._insert("stox_payments", {
            "id": payment_id,
            "payment_number": payment_number,
            "supplier_id": supplier_id,
            "invoice_id": invoice_id or None,
            "branch_code": branch,
            "paid_at": _day(payload.get("paid_at")),
            "amount": amount,
            "method": method,
            "reference": _text(payload.get("reference"), 120) or None,
            "created_by": actor,
            "created_at": now(),
        })
        self._post_ledger(branch, "Accounts payable", amount, 0, "payment",
                          payment_id, payment_number, actor)
        self._post_ledger(branch, "Bank", 0, amount, "payment",
                          payment_id, payment_number, actor)
        if invoice and amount + paid + EPS >= _num(invoice["total"]):
            self._write("update stox_supplier_invoices set status = 'paid' where id = ?",
                        (invoice_id,))
        self.audit(actor, "pay", "payment", payment_id, f"{payment_number} {amount:g}")
        return {"id": payment_id, "payment_number": payment_number, "amount": _round(amount)}

    def payments(self, limit: int = 200) -> list[dict[str, Any]]:
        return self._all(
            "select p.*, s.name as supplier_name, i.invoice_number from stox_payments p "
            "left join stox_suppliers s on s.id = p.supplier_id "
            "left join stox_supplier_invoices i on i.id = p.invoice_id "
            f"order by p.created_at desc limit {max(1, min(500, int(limit)))}"
        )

    def ledger(self, limit: int = 300) -> dict[str, Any]:
        rows = self._all(
            "select * from stox_ledger order by created_at desc, account "
            f"limit {max(1, min(1000, int(limit)))}"
        )
        totals = self._all(
            "select account, coalesce(sum(debit), 0) as debit, "
            "coalesce(sum(credit), 0) as credit from stox_ledger group by account order by account"
        )
        for row in totals:
            row["balance"] = _round(_num(row["debit"]) - _num(row["credit"]))
        return {"rows": rows, "accounts": totals}

    def summary(self) -> dict[str, Any]:
        po = self._one(
            "select count(*) as n, coalesce(sum(total_value), 0) as value "
            "from stox_purchase_orders where status not in ('cancelled', 'received')"
        ) or {}
        payable = self._one(
            "select coalesce(sum(total), 0) as total, count(*) as n "
            "from stox_supplier_invoices where status = 'open'"
        ) or {}
        paid = self._one("select coalesce(sum(amount), 0) as total from stox_payments") or {}
        ledger = self._one(
            "select coalesce(sum(debit), 0) as debit, coalesce(sum(credit), 0) as credit "
            "from stox_ledger"
        ) or {}
        return {
            "open_orders": int(po.get("n") or 0),
            "open_order_value": _round(po.get("value")),
            "open_invoices": int(payable.get("n") or 0),
            "payable": _round(payable.get("total")),
            "paid": _round(paid.get("total")),
            "debit": _round(ledger.get("debit")),
            "credit": _round(ledger.get("credit")),
        }

    # ---------- users ----------
    @staticmethod
    def _hash(password: str, salt: str) -> str:
        return hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt), 200_000
        ).hex()

    def users(self) -> list[dict[str, Any]]:
        rows = self._all(
            "select id, username, display_name, email, role, active, created_at, last_login, modules "
            "from stox_users order by created_at"
        )
        for row in rows:
            raw_modules = row.get("modules")
            row["custom_modules"] = access.parse_modules(raw_modules) is not None
            row["modules"] = access.modules_for(str(row.get("role") or "viewer"), raw_modules)
        return rows

    def create_user(self, payload: dict[str, Any], actor: str | None = None,
                    user_id: str | None = None) -> dict[str, Any]:
        username = _text(payload.get("username"), 80).lower()
        if not re.fullmatch(r"[a-z0-9._-]{3,80}", username):
            raise ValueError("The username needs 3-80 letters, numbers, dot, dash or underscore.")
        password = str(payload.get("password") or "")
        if len(password) < MIN_PASSWORD:
            raise ValueError(f"The password needs at least {MIN_PASSWORD} characters.")
        role = _text(payload.get("role"), 20) or "viewer"
        if role not in ROLES:
            raise ValueError(f"Role must be one of {', '.join(ROLES)}.")
        if self._one("select id from stox_users where username = ?", (username,)):
            raise ValueError(f"User {username} already exists.")
        modules = access.parse_modules(payload.get("modules")) if "modules" in payload else None
        user_id = user_id or _id()
        salt = secrets.token_hex(16)
        self._insert("stox_users", {
            "id": user_id,
            "username": username,
            "display_name": _text(payload.get("display_name"), 120) or username,
            "email": _text(payload.get("email"), 200),
            "role": role,
            "password_hash": self._hash(password, salt),
            "password_salt": salt,
            "active": 1,
            "created_at": now(),
            "modules": access.encode_modules(modules),
        })
        self.audit(actor, "create", "user", user_id, f"{username} ({role})")
        return {"id": user_id, "username": username, "role": role,
                "modules": access.modules_for(role, modules)}

    def set_user(self, user_id: str, payload: dict[str, Any],
                 actor: str | None = None) -> dict[str, Any]:
        user = self._one("select * from stox_users where id = ?", (user_id,))
        if not user:
            raise ValueError("That user does not exist.")
        fields, args = [], []
        if "role" in payload:
            role = _text(payload.get("role"), 20)
            if role not in ROLES:
                raise ValueError(f"Role must be one of {', '.join(ROLES)}.")
            fields.append("role = ?")
            args.append(role)
        if "display_name" in payload:
            name = _text(payload.get("display_name"), 120).strip()
            if name:
                fields.append("display_name = ?")
                args.append(name)
        if "modules" in payload:
            if payload.get("modules") in (None, ""):
                fields.append("modules = ?")
                args.append(None)
            elif isinstance(payload.get("modules"), (list, tuple)):
                picked = access.parse_modules(payload.get("modules"))
                fields.append("modules = ?")
                args.append(access.encode_modules(picked or []))
            else:
                raise ValueError("Send the modules as a list.")
        if "active" in payload:
            fields.append("active = ?")
            args.append(1 if payload.get("active") else 0)
        if "password" in payload and str(payload["password"]):
            password = str(payload["password"])
            if len(password) < MIN_PASSWORD:
                raise ValueError(f"The password needs at least {MIN_PASSWORD} characters.")
            salt = secrets.token_hex(16)
            fields += ["password_hash = ?", "password_salt = ?"]
            args += [self._hash(password, salt), salt]
        if not fields:
            raise ValueError("Send a role, a name, modules, an active flag or a new password.")
        self._write(f"update stox_users set {', '.join(fields)} where id = ?",
                    tuple(args) + (user_id,))
        if payload.get("active") is False:
            self._write("delete from stox_sessions where user_id = ?", (user_id,))
        self.audit(actor, "update", "user", user_id, user["username"])
        return {"ok": True}

    def login(self, username: str, password: str) -> dict[str, Any]:
        user = self._one("select * from stox_users where username = ?",
                         (_text(username, 80).lower(),))
        if not user or not user["active"]:
            raise ValueError("The username or the password is not correct.")
        if not hmac.compare_digest(self._hash(password, user["password_salt"]),
                                   user["password_hash"]):
            raise ValueError("The username or the password is not correct.")
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)).replace(
            microsecond=0).isoformat()
        self._insert("stox_sessions", {
            "token": token,
            "user_id": user["id"],
            "created_at": now(),
            "expires_at": expires,
        })
        self._write("update stox_users set last_login = ? where id = ?", (now(), user["id"]))
        self.audit(user["username"], "login", "user", user["id"], "Signed in")
        return {"token": token, "expires_at": expires, "user": {
            "id": user["id"], "username": user["username"],
            "display_name": user["display_name"], "role": user["role"],
            "modules": access.modules_for(user["role"], user.get("modules")),
            "custom_modules": access.parse_modules(user.get("modules")) is not None,
            "actions": list(access.ROLE_ACTIONS.get(user["role"], ())),
        }}

    def session(self, token: str) -> dict[str, Any] | None:
        if not token:
            return None
        row = self._one(
            "select s.token, s.expires_at, u.id, u.username, u.display_name, u.role, u.active, "
            "u.modules from stox_sessions s join stox_users u on u.id = s.user_id "
            "where s.token = ?",
            (token,),
        )
        if not row or not row["active"]:
            return None
        if str(row["expires_at"]) < now():
            return None
        return {"id": row["id"], "username": row["username"],
                "display_name": row["display_name"], "role": row["role"],
                "modules": access.modules_for(row["role"], row.get("modules")),
                "custom_modules": access.parse_modules(row.get("modules")) is not None,
                "actions": list(access.ROLE_ACTIONS.get(row["role"], ()))}

    def logout(self, token: str) -> dict[str, Any]:
        self._write("delete from stox_sessions where token = ?", (token,))
        return {"ok": True}


def erp_from_config(config: dict[str, str]) -> ERP:
    """One ERP client for the configured PostgreSQL database."""
    return ERP(config["uri"])


def demo_uri() -> str:
    """The SQLite file used by the acceptance script."""
    return os.getenv("STOX_ERP_DB", "file:stox-erp?mode=memory&cache=shared")
