"""
ops_acceptance.py — prove the warehouse, accounting, people, production,
asset and CRM rules against a temporary SQLite database.

The script runs the real SQL in backend/migrations/003_erp.sql and
004_erp_ops.sql. Every check reads back the row that the engine wrote.

    .venv/Scripts/python.exe scripts/ops_acceptance.py
"""

from __future__ import annotations

import sqlite3
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.core.ops import Ops  # noqa: E402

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


def build() -> Path:
    folder = tempfile.mkdtemp()
    database = Path(folder) / "ops.db"
    connection = sqlite3.connect(database)
    for name in ("003_erp.sql", "004_erp_ops.sql"):
        connection.executescript((ROOT / "backend" / "migrations" / name).read_text("utf-8"))
    connection.commit()
    connection.close()
    return database


def main() -> int:
    database = build()
    ops = Ops(f"sqlite:///{database.as_posix()}")

    status = ops.status()
    check("ops schema ready", status["schema_ready"], str(status.get("detail")))
    check("ops status counts a bin table", status["counts"].get("stox_bins") == 0,
          str(status["counts"].get("stox_bins")))

    # ---- a receipt to put away ----
    supplier = ops.save_supplier({"name": "Gulf Foods", "code": "GULF"}, "test")
    order = ops.create_order({
        "supplier_id": supplier["id"], "branch_code": "OUT-001",
        "lines": [{"item_key": "IT-1", "item_title": "Rice", "qty": 10, "unit_cost": 20}],
    }, "test")
    ops.set_order_status(order["id"], "submitted", "test")
    ops.set_order_status(order["id"], "approved", "test")
    order = ops.create_grn({"po_id": order["id"],
                            "lines": [{"item_key": "IT-1", "qty_received": 10}]}, "test")
    grn = order["grns"][0]
    grn_line = ops._one("select * from stox_grn_lines where grn_id = ?", (grn["id"],))

    # ---- bins ----
    bin_a = ops.save_bin({"branch_code": "OUT-001", "code": "a-01", "kind": "shelf"}, "test")
    check("bin code is upper case", bin_a["code"] == "A-01")
    expect_error("bin code is unique in a branch",
                 lambda: ops.save_bin({"branch_code": "OUT-001", "code": "A-01"}, "test"),
                 "already exists")
    bin_other = ops.save_bin({"branch_code": "OUT-002", "code": "A-01"}, "test")
    check("same bin code is allowed in another branch", bin_other["branch_code"] == "OUT-002")
    expect_error("unknown bin kind",
                 lambda: ops.save_bin({"branch_code": "OUT-001", "code": "B-1", "kind": "roof"},
                                      "test"),
                 "kind must be")

    # ---- put-away ----
    expect_error("put-away into another branch bin",
                 lambda: ops.put_away({"grn_id": grn["id"], "bin_id": bin_other["id"],
                                       "lines": [{"grn_line_id": grn_line["id"], "qty": 1}]},
                                      "test"),
                 "belongs to")
    expect_error("put-away more than received",
                 lambda: ops.put_away({"grn_id": grn["id"], "bin_id": bin_a["id"],
                                       "lines": [{"grn_line_id": grn_line["id"], "qty": 11}]},
                                      "test"),
                 "only 10")
    first = ops.put_away({"grn_id": grn["id"], "bin_id": bin_a["id"],
                          "lines": [{"item_key": "IT-1", "qty": 6}]}, "test")
    check("first put-away moved 6", first["qty"] == 6, str(first["qty"]))
    expect_error("second put-away more than the rest",
                 lambda: ops.put_away({"grn_id": grn["id"], "bin_id": bin_a["id"],
                                       "lines": [{"item_key": "IT-1", "qty": 5}]}, "test"),
                 "only 10")
    ops.put_away({"grn_id": grn["id"], "bin_id": bin_a["id"],
                  "lines": [{"item_key": "IT-1", "qty": 4}]}, "test")
    stock = ops.bin_stock("OUT-001")
    check("bin holds 10 units", len(stock) == 1 and float(stock[0]["qty"]) == 10, str(stock))
    receipt = ops.receipts("OUT-001")[0]
    check("receipt shows it is fully placed", float(receipt["placed_qty"]) == 10,
          str(receipt["placed_qty"]))

    # ---- counts ----
    expect_error("a count needs a counted item",
                 lambda: ops.create_count({"bin_id": bin_a["id"], "lines": []}, "test"),
                 "at least one")
    count = ops.create_count({
        "bin_id": bin_a["id"],
        "lines": [{"item_key": "IT-1", "counted_qty": 9, "note": "one bag split"}],
    }, "test")
    check("count expected 10", float(count["lines"][0]["expected_qty"]) == 10,
          str(count["lines"][0]["expected_qty"]))
    check("count variance is -1", float(count["lines"][0]["variance"]) == -1,
          str(count["lines"][0]["variance"]))
    check("count marks one variance line", count["variance_lines"] == 1)
    listed = ops.counts("OUT-001")
    check("count is listed", len(listed) == 1 and listed[0]["bin_code"] == "A-01",
          str(listed))

    # ---- returns to supplier ----
    expect_error("return more than received",
                 lambda: ops.create_supplier_return({"grn_id": grn["id"], "lines": [
                     {"item_key": "IT-1", "qty": 11}]}, "test"), "only 10")
    back = ops.create_supplier_return({"grn_id": grn["id"], "lines": [
        {"item_key": "IT-1", "qty": 2, "reason": "damaged"}]}, "test")
    check("return value uses the receipt cost", back["value"] == 40, str(back["value"]))
    expect_error("the same unit cannot be returned twice",
                 lambda: ops.create_supplier_return({"grn_id": grn["id"], "lines": [
                     {"item_key": "IT-1", "qty": 9}]}, "test"), "only 8")

    # ---- chart of accounts ----
    accounts = ops.accounts()
    check("factory chart is seeded", len(accounts) >= 15, str(len(accounts)))
    check("chart covers every posting name",
          {"Bank", "Accounts payable", "Goods received", "Stock in transit",
           "Purchases", "Tax recoverable"} <= {row["name"] for row in accounts})
    expect_error("duplicate account code",
                 lambda: ops.save_account({"code": "1010", "name": "Cash", "kind": "asset"},
                                          "test"), "already used")
    expect_error("unknown account kind",
                 lambda: ops.save_account({"code": "7000", "name": "Odd", "kind": "mystery"},
                                          "test"), "kind must be")
    ops.save_account({"code": "6100", "name": "Rent", "kind": "expense"}, "test")
    expect_error("a posting to an account outside the chart",
                 lambda: ops._post_ledger("OUT-001", "No such account", 1, 0, "test", "x", "x"),
                 "chart of accounts")

    # ---- people ----
    employee = ops.save_employee({
        "employee_number": "EMP-1", "full_name": "Amal Nasser", "branch_code": "OUT-001",
        "job_title": "Cashier", "hire_date": "2026-01-05", "salary": 4000,
    }, "test")
    check("employee saved", employee["status"] == "active")
    expect_error("employee number is unique",
                 lambda: ops.save_employee({"full_name": "Other", "branch_code": "OUT-001",
                                            "employee_number": "EMP-1"}, "test"),
                 "already used")
    leave = ops.request_leave({"employee_id": employee["id"], "start_date": "2026-12-20",
                               "end_date": "2026-12-22", "status": "approved"}, "test")
    check("leave counts the days", leave["days"] == 3, str(leave["days"]))
    expect_error("overlapping leave is refused",
                 lambda: ops.request_leave({"employee_id": employee["id"],
                                            "start_date": "2026-12-22",
                                            "end_date": "2026-12-24"}, "test"),
                 "already has leave")
    expect_error("leave ends before it starts",
                 lambda: ops.request_leave({"employee_id": employee["id"],
                                            "start_date": "2026-12-30",
                                            "end_date": "2026-12-28"}, "test"),
                 "before the start")
    ops.set_leave(leave["id"], {"status": "pending"}, "test")
    check("leave status changes", ops.leave()[0]["status"] == "pending")

    # ---- production ----
    expect_error("a product cannot use itself",
                 lambda: ops.save_bom({"name": "Box", "output_key": "IT-1", "lines": [
                     {"component_key": "IT-1", "qty": 1}]}, "test"), "itself")
    bom = ops.save_bom({
        "name": "Gift box", "output_key": "BOX-1", "output_qty": 1,
        "lines": [{"component_key": "IT-1", "qty": 0.5},
                  {"component_key": "IT-2", "qty": 1}],
    }, "test")
    check("bill of materials has 2 components", bom["line_count"] == 2)
    production = ops.create_production_order({"bom_id": bom["id"], "branch_code": "OUT-001",
                                              "qty_planned": 10}, "test")
    expect_error("produced more than planned",
                 lambda: ops.complete_production(production["id"],
                                                 {"qty_produced": 11}, "test"),
                 "plan is 10")
    partial = ops.complete_production(production["id"], {"qty_produced": 6}, "test")
    check("partial production is in progress", partial["status"] == "in_progress",
          partial["status"])
    done = ops.complete_production(production["id"], {"qty_produced": 4}, "test")
    check("production is done", done["status"] == "done", done["status"])
    check("component usage follows the output",
          abs(float(done["usage"][0]["qty"]) - 5) < 0.001, str(done["usage"]))
    expect_error("a done order cannot produce more",
                 lambda: ops.complete_production(production["id"], {"qty_produced": 1}, "test"),
                 "is done")

    # ---- assets ----
    asset = ops.save_asset({
        "asset_code": "CH-1", "name": "Chiller", "branch_code": "OUT-001",
        "acquired_on": "2026-11-01", "cost": 1200, "salvage": 0, "life_months": 12,
    }, "test")
    check("asset saved", asset["asset_code"] == "CH-1")
    expect_error("salvage above cost",
                 lambda: ops.save_asset({"asset_code": "X", "name": "X",
                                         "branch_code": "OUT-001", "cost": 10,
                                         "salvage": 20}, "test"), "more than the cost")
    late = ops.depreciate({"period": "2026-10"}, "test")
    check("an asset is not depreciated before it arrives", not late["posted"], str(late["skipped"]))
    first_month = ops.depreciate({"period": "2026-12"}, "test")
    check("one month of depreciation", first_month["total"] == 100, str(first_month))
    again = ops.depreciate({"period": "2026-12"}, "test")
    check("the same month is never posted twice", not again["posted"], str(again["skipped"]))
    ledger = ops.ledger()
    debits = sum(float(row["debit"]) for row in ledger["rows"]
                 if row["account"] == "Depreciation expense")
    credits = sum(float(row["credit"]) for row in ledger["rows"]
                  if row["account"] == "Accumulated depreciation")
    check("depreciation posts both sides", abs(debits - credits) < 0.001,
          f"{debits} / {credits}")
    check("depreciation history is kept", len(ops.depreciation("2026-12")) == 1)

    # ---- CRM ----
    customer = ops.save_customer({"name": "Corner Shop", "branch_code": "OUT-001",
                                  "phone": "0501234567"}, "test")
    check("customer code is derived", customer["code"] == "CORNER-SHOP", customer["code"])
    expect_error("customer code is unique",
                 lambda: ops.save_customer({"name": "Other", "code": "CORNER-SHOP",
                                            "branch_code": "OUT-001"}, "test"),
                 "already used")
    expect_error("activity kind is known",
                 lambda: ops.log_activity({"customer_id": customer["id"], "kind": "pigeon",
                                           "subject": "Hi"}, "test"), "kind must be")
    ops.log_activity({"customer_id": customer["id"], "kind": "visit",
                      "subject": "Shelf check", "body": "Two facings missing"}, "test")
    check("activity is listed with the customer", ops.activities()[0]["customer_name"] == "Corner Shop")
    expect_error("activity needs a subject",
                 lambda: ops.log_activity({"customer_id": customer["id"]}, "test"),
                 "short subject")

    # ---- period lock ----
    month = datetime.now(timezone.utc).date().isoformat()[:7]
    ops.set_period({"period": month}, "test")
    locked = ops.periods()
    check("period is locked", month in locked["locked"], str(locked["locked"]))
    expect_error("a payment in a locked period is refused",
                 lambda: ops.create_payment({"supplier_id": supplier["id"],
                                             "branch_code": "OUT-001", "amount": 1}, "test"),
                 "locked")
    expect_error("reopening a locked period is refused",
                 lambda: ops.set_period({"period": month, "status": "open"}, "test"),
                 "locked only")

    print()
    print(f"{PASS} passed, {FAIL} failed")
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
