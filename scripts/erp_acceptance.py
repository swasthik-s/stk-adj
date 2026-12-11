"""
erp_acceptance.py — prove the procurement, match, finance and user rules.

It runs against a temporary SQLite database and the real SQL in
backend/migrations/003_erp.sql. No mock: each check reads back the row that the
engine wrote. PostgreSQL shares the same statements; this script cannot prove
the PostgreSQL server path, only the SQL that both databases run.

    .venv/Scripts/python.exe scripts/erp_acceptance.py
"""

from __future__ import annotations

import sqlite3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.core.erp import ERP  # noqa: E402

PASS = 0
FAIL = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"ok   {name}")
    else:
        FAIL += 1
        print(f"FAIL {name} {detail}")


def expect_error(name: str, action, contains: str = "") -> None:
    try:
        action()
    except ValueError as exc:
        check(name, contains.lower() in str(exc).lower(), f"({exc})")
    except Exception as exc:  # noqa: BLE001
        check(name, False, f"({type(exc).__name__}: {exc})")
    else:
        check(name, False, "(no error raised)")


def main() -> int:
    with tempfile.TemporaryDirectory() as folder:
        database = Path(folder) / "erp.db"
        connection = sqlite3.connect(database)
        sql = (ROOT / "backend" / "migrations" / "003_erp.sql").read_text("utf-8")
        connection.executescript(sql)
        connection.commit()
        connection.close()

        erp = ERP(f"sqlite:///{database.as_posix()}")

        status = erp.status()
        check("schema ready", status["schema_ready"], str(status))
        check("first account is open", "administrator" in status["detail"], status["detail"])

        # ---- supplier ----
        supplier = erp.save_supplier({
            "name": "Gulf Foods LLC", "code": "GULF",
            "terms_days": 30, "lead_time_days": 4,
        }, "setup")
        check("supplier saved", supplier.get("code") == "GULF")
        expect_error("duplicate supplier code",
                     lambda: erp.save_supplier({"name": "Other", "code": "GULF"}, "setup"),
                     "already used")

        # ---- purchase order ----
        expect_error("order needs a line",
                     lambda: erp.create_order({"supplier_id": supplier["id"],
                                               "branch_code": "OUT-001", "lines": []}, "setup"),
                     "at least one line")
        order = erp.create_order({
            "supplier_id": supplier["id"], "branch_code": "OUT-001",
            "expected_date": "2026-12-20",
            "lines": [
                {"item_key": "IT-1", "item_title": "Rice 5kg", "qty": 10, "unit_cost": 20},
                {"item_key": "IT-2", "item_title": "Oil 1L", "qty": 5, "unit_cost": 8},
            ],
        }, "setup")
        check("order total", abs(float(order["total_value"]) - 240) < 0.001,
              str(order["total_value"]))
        expect_error("good receipt before approval",
                     lambda: erp.create_grn({"po_id": order["id"],
                                             "lines": [{"item_key": "IT-1", "qty_received": 10}]},
                                            "setup"),
                     "approved")
        order = erp.set_order_status(order["id"], "submitted", "setup")
        order = erp.set_order_status(order["id"], "approved", "setup")
        check("order approved", order["status"] == "approved")

        # ---- goods receipt ----
        order = erp.create_grn({
            "po_id": order["id"], "received_date": "2026-12-15",
            "lines": [
                {"item_key": "IT-1", "qty_received": 10},
                {"item_key": "IT-2", "qty_received": 4},
            ],
        }, "setup")
        check("partial receipt status", order["status"] == "partially_received", order["status"])
        line_two = next(row for row in order["lines"] if row["item_key"] == "IT-2")
        check("received quantity stored", abs(float(line_two["received_qty"]) - 4) < 0.001)

        # ---- invoice ----
        invoice = erp.create_invoice({
            "invoice_number": "INV-9001", "supplier_id": supplier["id"],
            "po_id": order["id"], "invoice_date": "2026-12-16", "tax": 16,
            "lines": [
                {"item_key": "IT-1", "qty": 10, "unit_cost": 20},
                {"item_key": "IT-2", "qty": 4, "unit_cost": 9},
            ],
        }, "setup")
        check("invoice total", abs(float(invoice["total"]) - 252) < 0.001,
              str(invoice["total"]))
        expect_error("duplicate invoice",
                     lambda: erp.create_invoice({"invoice_number": "INV-9001",
                                                 "supplier_id": supplier["id"],
                                                 "branch_code": "OUT-001",
                                                 "lines": [{"item_key": "IT-1", "qty": 1,
                                                            "unit_cost": 1}]}, "setup"),
                     "already saved")

        # ---- three-way match ----
        match = erp.match(order["id"], "setup")
        summary = match["summary"]
        check("match has two lines", summary["lines"] == 2, str(summary))
        check("one line disagrees", summary["variance"] == 1, str(summary))
        check("no line is incomplete", summary["incomplete"] == 0, str(summary))
        variance = next(row for row in match["rows"] if row["status"] == "variance")
        check("variance names the price", "Invoice cost" in str(variance["detail"]),
              str(variance["detail"]))
        check("variance amount", abs(float(variance["amount"]) - 4) < 0.001,
              str(variance["amount"]))

        # ---- finance ----
        expect_error("overpayment blocked",
                     lambda: erp.create_payment({"invoice_id": invoice["id"],
                                                 "amount": 500}, "setup"),
                     "open balance")
        payment = erp.create_payment({"invoice_id": invoice["id"], "amount": 252}, "setup")
        check("payment number", str(payment["payment_number"]).startswith("PAY-"))
        invoices = erp.invoices()
        check("invoice is paid", invoices["rows"][0]["status"] == "paid",
              str(invoices["rows"][0]))
        ledger = erp.ledger()
        accounts = {row["account"]: row for row in ledger["accounts"]}
        check("accounts payable settled after payment",
              abs(float(accounts["Accounts payable"]["balance"])) < 0.001,
              str(accounts.get("Accounts payable")))
        summary = erp.summary()
        check("summary paid", abs(summary["paid"] - 252) < 0.001, str(summary))
        check("ledger debit equals credit",
              abs(summary["debit"] - summary["credit"]) < 0.001, str(summary))

        # ---- users ----
        expect_error("short password",
                     lambda: erp.create_user({"username": "amal", "password": "short"},
                                             "setup"),
                     "at least")
        user = erp.create_user({"username": "Amal", "display_name": "Amal",
                                "role": "manager", "password": "correct-horse"}, "setup")
        check("user created", user["role"] == "manager")
        expect_error("wrong password", lambda: erp.login("amal", "wrong"), "not correct")
        session = erp.login("amal", "correct-horse")
        check("login token", bool(session["token"]))
        me = erp.session(session["token"])
        check("session resolves", (me or {}).get("username") == "amal", str(me))
        check("password is not stored in clear",
              not any("correct-horse" in str(value) for value in erp.users()[0].values()))
        erp.logout(session["token"])
        check("logout ends the session", erp.session(session["token"]) is None)
        erp.set_user(user["id"], {"role": "admin"}, "setup")
        check("role changed", erp.users()[0]["role"] == "admin")
        status = erp.status()
        check("status counts users", status["counts"]["stox_users"] == 1, str(status["counts"]))

    print()
    print(f"{PASS} passed, {FAIL} failed")
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
