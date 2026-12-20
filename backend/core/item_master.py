"""
item_master.py — the column item master table and the mapping from Item JSON.

The item master table has one column per item master header (49 headers).
Column names are the exact header names. The app keeps its full Item objects
in `items` (JSON); every save also writes the flat `item_master` row.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

MIGRATION = Path(__file__).resolve().parent.parent / "migrations" / "005_item_master.sql"

HEADERS: tuple[str, ...] = (
    "Item Barcode",
    "Item Name",
    "Item No",
    "Unit",
    "CF",
    "Stock",
    "Stock Multi",
    "Cost",
    "Selling",
    "Category",
    "Group",
    "Brand",
    "Margin%",
    "Markup%",
    "Pack Qty",
    "LP Price",
    "Tax",
    "TaxPer",
    "IsNonStockItem",
    "IsMainBundleItem",
    "IsBundleItem",
    "Packing",
    "MRP Tax",
    "Net MRP",
    "MRP2 Tax",
    "Class",
    "Supplier Code",
    "Supplier",
    "Selling2",
    "Sales (Inc VAT)",
    "MainItemName",
    "MainItemBarcode",
    "IsPrefixItem",
    "IsMainItem",
    "Is Batch",
    "Excise%",
    "Allow Selling Edit",
    "Allow Cost Edit",
    "Net MRP2",
    "IsHide",
    "WAC",
    "Is Active",
    "Cost Inc.Vat",
)


def schema() -> str:
    """The item master DDL, from the migration file (one source of truth)."""
    return MIGRATION.read_text("utf-8")


def quote(name: str) -> str:
    """Quote a column name for a psycopg query that takes parameters.

    psycopg reads % as a placeholder marker, so % inside an identifier is
    doubled (for example "Margin%%").
    """
    return '"' + name.replace('"', '""').replace("%", "%%") + '"'


def _number(value: Any, default: float | None = None) -> float | None:
    if value is None or value == "" or isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if number == number else default  # NaN guard


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _pct(part: float | None, whole: float | None) -> float | None:
    if part is None or whole is None or whole == 0:
        return None
    return round(part / whole * 100.0, 4)


def row_from_item(item: dict[str, Any]) -> dict[str, Any]:
    """Map one app Item to the 49 item master columns."""
    item_no = _text(item.get("itemNumber")).strip() or _text(item.get("id")).strip()
    cost = _number(item.get("cost"))
    selling = _number(item.get("price"))
    wac = _number(item.get("wac"))
    tax_per = _number(item.get("taxRate"))
    rate = (tax_per or 0.0) / 100.0

    margin = None
    markup = None
    if selling is not None and cost is not None:
        margin = _pct(selling - cost, selling)
        markup = _pct(selling - cost, cost)

    tax = None
    sales_inc_vat = None
    if selling is not None:
        tax = round(selling * rate, 4)
        sales_inc_vat = round(selling + tax, 4)
    cost_inc_vat = round(cost * (1.0 + rate), 4) if cost is not None else None

    return {
        "Item Barcode": _text(item.get("barcode")).strip(),
        "Item Name": _text(item.get("name")).strip(),
        "Item No": item_no,
        "Unit": _text(item.get("baseUnit")).strip() or None,
        "CF": _number(item.get("conversionFactor"), 1.0),
        "Stock": _number(item.get("stock"), 0.0),
        "Stock Multi": _number(item.get("outerStock"), 0.0),
        "Cost": cost,
        "Selling": selling,
        "Category": _text(item.get("category")).strip() or None,
        "Group": _text(item.get("group")).strip() or None,
        "Brand": _text(item.get("brand")).strip() or None,
        "Margin%": margin,
        "Markup%": markup,
        "Pack Qty": _number(item.get("packSize"), 1.0),
        "LP Price": _number(item.get("lpPrice")),
        "Tax": tax,
        "TaxPer": tax_per,
        "IsNonStockItem": bool(item.get("isNonStockItem", False)),
        "IsMainBundleItem": bool(item.get("isMainBundleItem", False)),
        "IsBundleItem": bool(item.get("isBundleItem", False)),
        "Packing": _text(item.get("packing")).strip() or None,
        "MRP Tax": _number(item.get("mrpTax")),
        "Net MRP": _number(item.get("netMrp"), selling),
        "MRP2 Tax": _number(item.get("mrp2Tax")),
        "Class": _text(item.get("itemClass")).strip() or None,
        "Supplier Code": _text(item.get("supplierCode")).strip() or None,
        "Supplier": _text(item.get("supplierName")).strip() or None,
        "Selling2": _number(item.get("selling2")),
        "Sales (Inc VAT)": sales_inc_vat,
        "MainItemName": _text(item.get("mainItemName")).strip() or None,
        "MainItemBarcode": _text(item.get("mainItemBarcode")).strip() or None,
        "IsPrefixItem": bool(item.get("isPrefixItem", False)),
        "IsMainItem": bool(item.get("isMainItem", False)),
        "Is Batch": bool(item.get("isBatch", False)),
        "Excise%": _number(item.get("excisePct"), 0.0),
        "Allow Selling Edit": bool(item.get("allowSellingEdit", True)),
        "Allow Cost Edit": bool(item.get("allowCostEdit", True)),
        "Net MRP2": _number(item.get("netMrp2")),
        "IsHide": bool(item.get("isHide", False)),
        "WAC": wac,
        "Is Active": bool(item.get("isActive", True)),
        "Cost Inc.Vat": cost_inc_vat,
    }


COLUMNS = ", ".join(quote(header) for header in HEADERS)
MARKS = ", ".join("%s" for _ in HEADERS)
UPDATES = ", ".join(f"{quote(header)} = excluded.{quote(header)}" for header in HEADERS
                    if header != "Item No")
UPSERT_SQL = (
    f"insert into item_master ({COLUMNS}, updated_at) "
    f"values ({MARKS}, now()) "
    f"on conflict ({quote('Item No')}) do update set {UPDATES}, updated_at = now()"
)


def row_values(item: dict[str, Any]) -> tuple[Any, ...]:
    row = row_from_item(item)
    return tuple(row[header] for header in HEADERS)
