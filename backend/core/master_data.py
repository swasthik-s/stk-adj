"""
master_data.py — engine for the item master sheet (iTrade 43 headers).

One item has one barcode, or many barcodes (child barcodes) under one main
barcode. `import_sheet` reads the whole master file, cleans it, groups the
barcodes and writes both `items` (JSON) and `item_master` (columns).

Grouping rules (in order):
1. A row whose `MainItemBarcode` points to another barcode in the file is a
   child of that row.
2. Rows with the same `Item No` are one item. The main row is the row with
   `IsMainItem` set, else the row with the lowest CF (base unit), else the row
   with the largest stock, else the first row.
3. Rows with no `Item No` are grouped by name + brand + category. When one
   `Item No` group has the same name, those rows join that group.
4. A group with more than one row gets one main barcode: the main row keeps
   `IsMainItem = true`; every child row gets `MainItemBarcode` and
   `MainItemName` of the main row.
5. A single-barcode item stays as it is (`IsMainItem = false`).

After grouping the engine computes Margin%, Markup%, Tax, Sales (Inc VAT) and
Cost Inc.Vat from Cost, Selling and TaxPer.
"""

from __future__ import annotations

import io
import math
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pandas as pd
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import item_master, sync_worker

HEADERS = item_master.HEADERS
_q = item_master.quote
BATCH = 1000

TEXT_FIELDS = {
    "Item Barcode", "Item Name", "Item No", "Unit", "Category", "Group", "Brand",
    "Packing", "Class", "Supplier Code", "Supplier", "MainItemName", "MainItemBarcode",
}
BOOL_FIELDS = {
    "IsNonStockItem", "IsMainBundleItem", "IsBundleItem", "IsPrefixItem", "IsMainItem",
    "Is Batch", "Allow Selling Edit", "Allow Cost Edit", "IsHide", "Is Active",
}
BOOL_DEFAULT = {"Allow Selling Edit": True, "Allow Cost Edit": True, "Is Active": True}
NUM_DEFAULT = {"CF": 1.0, "Pack Qty": 1.0, "Stock": 0.0, "Stock Multi": 0.0, "Excise%": 0.0}
COMPUTED = ("Margin%", "Markup%", "Tax", "Sales (Inc VAT)", "Cost Inc.Vat")
EMPTY = {"", "nan", "none", "null", "n/a", "#n/a", "-"}

# Extra names found in real sheets. Keys are normalised header names.
ALIASES = {
    "barcode": "Item Barcode", "itemcode": "Item Barcode", "itemcodebarcode": "Item Barcode",
    "description": "Item Name", "itemdescription": "Item Name", "name": "Item Name",
    "itemnumber": "Item No", "itemno": "Item No", "sku": "Item No",
    "stockmulti": "Stock Multi",
    "margin": "Margin%", "markup": "Markup%",
    "costprice": "Cost", "sellingprice": "Selling", "saleprice": "Selling", "price": "Selling",
    "taxpercent": "TaxPer", "taxrate": "TaxPer", "taxperc": "TaxPer", "vat": "TaxPer",
    "mainbarcode": "MainItemBarcode", "parentbarcode": "MainItemBarcode", "mainitemcode": "MainItemBarcode",
    "mainname": "MainItemName", "mainitem": "MainItemName",
    "mrp": "Net MRP", "mrp2": "Net MRP2",
    "active": "Is Active", "batch": "Is Batch", "itemclass": "Class",
    "suppliername": "Supplier", "supplierid": "Supplier Code",
}


# ---------- helpers ----------

def norm_key(name: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(name).lower())


def _text_empty(value: Any) -> bool:
    return value is None or str(value).strip().lower() in EMPTY


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    return "" if text.lower() in EMPTY else text


def _clean_barcode(value: Any) -> str:
    text = "" if value is None else str(value).strip()
    if text.lower() in EMPTY:
        return ""
    if re.fullmatch(r"\d+\.0+", text):
        text = text.split(".")[0]
    if re.fullmatch(r"\d+(\.\d+)?[eE][+]?\d+", text):
        try:
            text = str(int(Decimal(text)))
        except Exception:
            pass
    return re.sub(r"\s+", "", text)


def _num(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        text = str(value).strip().replace(",", "")
        if text.lower() in EMPTY:
            return None
        try:
            number = float(text)
        except ValueError:
            return None
    if number != number or math.isinf(number):
        return None
    return number


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in ("1", "true", "yes", "y", "t", "x"):
        return True
    if text in ("0", "false", "no", "n", "f", ""):
        return False
    try:
        return float(text) != 0
    except ValueError:
        return False


# numeric(18,4) holds values below 10^14. Anything larger cannot be stored.
NUM_LIMIT = 1e14


def _fit(value: float | None, digits: int = 4) -> float | None:
    """Round to the column scale. Return None when the value is too large."""
    if value is None or value != value or math.isinf(value):
        return None
    value = round(value, digits)
    return None if abs(value) >= NUM_LIMIT else value


def _pct(part: float | None, whole: float | None) -> float | None:
    if part is None or whole is None or whole == 0:
        return None
    return _fit(part / whole * 100.0)


def derive(row: dict[str, Any]) -> dict[str, Any]:
    """Compute the columns that come from Cost, Selling and TaxPer."""
    cost, selling = _num(row.get("Cost")), _num(row.get("Selling"))
    tax_per = _num(row.get("TaxPer"))
    rate = (tax_per or 0.0) / 100.0
    tax = _fit(selling * rate) if selling is not None else None
    row["Margin%"] = _pct(selling - cost, selling) if cost is not None and selling is not None else None
    row["Markup%"] = _pct(selling - cost, cost) if cost is not None and selling is not None else None
    row["Tax"] = tax
    row["Sales (Inc VAT)"] = _fit(selling + tax) if selling is not None and tax is not None else None
    row["Cost Inc.Vat"] = _fit(cost * (1.0 + rate)) if cost is not None else None
    return row


# ---------- read the sheet ----------

def read_table(raw: bytes, filename: str) -> tuple[list[str], list[list[Any]]]:
    """Read the whole sheet (CSV or Excel) as text. No row limit."""
    suffix = Path(filename or "sheet").suffix.lower()
    buf = io.BytesIO(raw)
    if suffix in (".csv", ".txt", ".tsv"):
        frame = pd.read_csv(buf, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    elif suffix in (".xlsx", ".xlsm", ".xltx", ".xltm"):
        frame = pd.read_excel(buf, dtype=str, keep_default_na=False, engine="openpyxl")
    elif suffix == ".xls":
        frame = pd.read_excel(buf, dtype=str, keep_default_na=False)
    else:
        raise ValueError("Use an Excel file (.xlsx) or a CSV file.")
    headers = [str(c).strip() for c in frame.columns]
    return headers, frame.values.tolist()


def map_headers(headers: list[str]) -> tuple[dict[str, int], list[str]]:
    """Link the file headers to the 43 master headers."""
    index: dict[str, int] = {}
    for i, header in enumerate(headers):
        index.setdefault(norm_key(header), i)
    mapping: dict[str, int] = {}
    used: set[int] = set()
    for header in HEADERS:
        key = norm_key(header)
        if key in index:
            mapping[header] = index[key]
            used.add(index[key])
    for header in HEADERS:
        if header in mapping:
            continue
        for alias, target in ALIASES.items():
            if target == header and alias in index and index[alias] not in used:
                mapping[header] = index[alias]
                used.add(index[alias])
                break
    extra = [headers[i] for i in range(len(headers)) if i not in used and headers[i]]
    return mapping, extra


def _value(header: str, raw: Any) -> Any:
    if header in TEXT_FIELDS:
        return _clean_text(raw)
    if header in BOOL_FIELDS:
        return _bool(raw) if not _text_empty(raw) else BOOL_DEFAULT.get(header, False)
    number = _num(raw)
    if number is None or abs(number) >= NUM_LIMIT:
        return NUM_DEFAULT.get(header)
    return number


def clean_rows(table: list[list[Any]], mapping: dict[str, int]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for raw in table:
        row = {h: _value(h, raw[mapping[h]] if h in mapping and mapping[h] < len(raw) else None)
               for h in HEADERS}
        row["Item Barcode"] = _clean_barcode(row["Item Barcode"])
        rows.append(row)
    return rows


def clean_row_dict(raw: dict[str, Any]) -> dict[str, Any]:
    """Clean one row from the editor (keys are the master headers)."""
    row = {h: _value(h, raw.get(h)) for h in HEADERS}
    row["Item Barcode"] = _clean_barcode(row["Item Barcode"])
    row["Item No"] = _clean_text(row["Item No"])
    return row


# ---------- grouping engine ----------

def _pick_main(rows: list[dict[str, Any]], idxs: list[int]) -> int:
    flagged = [i for i in idxs if rows[i].get("IsMainItem")]
    if len(flagged) == 1:
        return flagged[0]
    pool = flagged or idxs
    return min(pool, key=lambda i: (
        rows[i]["CF"] if rows[i]["CF"] is not None else 1.0,
        -(rows[i]["Stock"] or 0.0),
        i,
    ))


def unique_barcodes(rows: list[dict[str, Any]], warnings: list[str]) -> None:
    """Every row gets one unique, non-empty barcode."""
    seen: dict[str, int] = {}
    for i, row in enumerate(rows):
        bc = _clean_barcode(row["Item Barcode"])
        if not bc:
            stem = re.sub(r"[^A-Za-z0-9]", "", row["Item No"]) or f"ROW{i + 2}"
            bc = f"NOBAR-{stem}"
            warnings.append(f"Row {i + 2}: no barcode. Barcode set to {bc}.")
        stem = bc
        count = 1
        while bc in seen:
            count += 1
            bc = f"{stem}-{count}"
        if row["Item Barcode"] and bc != row["Item Barcode"]:
            warnings.append(f"Row {i + 2}: barcode {row['Item Barcode']} is a duplicate. Barcode set to {bc}.")
        seen[bc] = 1
        row["Item Barcode"] = bc


def assign_groups(rows: list[dict[str, Any]], warnings: list[str]) -> dict[str, int]:
    """Set IsMainItem, MainItemBarcode and MainItemName on every row."""
    n = len(rows)
    by_barcode: dict[str, int] = {}
    for i, row in enumerate(rows):
        by_barcode.setdefault(row["Item Barcode"], i)

    leader: list[int | None] = [None] * n

    # Rule 1: explicit MainItemBarcode.
    for i, row in enumerate(rows):
        mb = _clean_barcode(row.get("MainItemBarcode"))
        if not mb or mb == row["Item Barcode"]:
            continue
        j = by_barcode.get(mb)
        if j is None:
            warnings.append(
                f"Row {i + 2}: MainItemBarcode {mb} is not in the file. Row kept as a single item.")
            row["MainItemBarcode"] = ""
            row["MainItemName"] = ""
            continue
        if j != i:
            leader[i] = j

    def resolve(i: int) -> int | None:
        seen: set[int] = set()
        j = leader[i]
        while j is not None and leader[j] is not None and j not in seen:
            seen.add(j)
            j = leader[j]
        return None if j == i else j

    for i in range(n):
        leader[i] = resolve(i)

    def name_key(row: dict[str, Any]) -> tuple[str, str, str]:
        return (row["Item Name"].casefold(), row["Brand"].casefold(), row["Category"].casefold())

    # Rule 2 and 3: buckets by Item No, else by name + brand + category.
    buckets: dict[tuple[Any, ...], list[int]] = {}
    order: list[tuple[Any, ...]] = []
    for i, row in enumerate(rows):
        if leader[i] is not None:
            continue
        if row["Item No"]:
            key: tuple[Any, ...] = ("no", row["Item No"].casefold())
        elif row["Item Name"]:
            key = ("name",) + name_key(row)
        else:
            key = ("row", i)
        if key not in buckets:
            buckets[key] = []
            order.append(key)
        buckets[key].append(i)

    no_groups: dict[tuple[str, str, str], list[tuple[Any, ...]]] = {}
    for key in order:
        if key[0] == "no":
            no_groups.setdefault(name_key(rows[buckets[key][0]]), []).append(key)

    groups: list[list[int]] = []
    for key in order:
        idxs = buckets[key]
        if key[0] == "name":
            same = no_groups.get(key[1:]) or []
            if len(same) == 1:
                buckets[same[0]].extend(idxs)
                continue
        groups.append(idxs)

    for idxs in groups:
        if len(idxs) < 2:
            continue
        main = _pick_main(rows, idxs)
        for i in idxs:
            if i != main:
                leader[i] = main

    for i in range(n):
        leader[i] = resolve(i)

    # Rule 4 and 5: set the flags.
    children: dict[int, int] = {}
    for i in range(n):
        if leader[i] is not None:
            children[leader[i]] = children.get(leader[i], 0) + 1

    multi = child_count = 0
    for i, row in enumerate(rows):
        if i in children:
            row["IsMainItem"] = True
            row["MainItemBarcode"] = ""
            row["MainItemName"] = ""
            multi += 1
        elif leader[i] is not None:
            main = rows[leader[i]]
            row["IsMainItem"] = False
            row["MainItemBarcode"] = main["Item Barcode"]
            row["MainItemName"] = main["Item Name"]
            child_count += 1
        else:
            row["IsMainItem"] = False
            row["MainItemBarcode"] = ""
            row["MainItemName"] = ""

    return {
        "rows": n,
        "items": n - child_count,
        "single_items": n - child_count - multi,
        "multi_items": multi,
        "child_barcodes": child_count,
    }


# ---------- item JSON ----------

def item_from_row(row: dict[str, Any], existing: dict[str, Any] | None = None,
                  children: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    base = existing if isinstance(existing, dict) else {}
    item = dict(base)
    item.update({
        "id": base.get("id") or row["Item Barcode"],
        "itemNumber": row["Item No"] or row["Item Barcode"],
        "barcode": row["Item Barcode"],
        "name": row["Item Name"],
        "brand": row["Brand"] or "",
        "category": row["Category"] or "",
        "baseUnit": row["Unit"] or "PCS",
        "conversionFactor": row["CF"] if row["CF"] is not None else 1.0,
        "stock": row["Stock"] or 0.0,
        "outerStock": row["Stock Multi"] or 0.0,
        "cost": row["Cost"],
        "wac": row["WAC"],
        "price": row["Selling"],
        "taxRate": row["TaxPer"],
        "packSize": row["Pack Qty"] if row["Pack Qty"] is not None else 1.0,
        "supplierName": row["Supplier"] or "",
        "extraBarcodes": [
            {"barcode": c["Item Barcode"], "unit": c["Unit"] or "PCS",
             "conversionToBase": c["CF"] if c["CF"] is not None else 1.0}
            for c in (children or [])
        ],
        "group": row["Group"] or "",
        "supplierCode": row["Supplier Code"] or "",
        "selling2": row["Selling2"],
        "lpPrice": row["LP Price"],
        "packing": row["Packing"] or "",
        "mrpTax": row["MRP Tax"],
        "netMrp": row["Net MRP"],
        "mrp2Tax": row["MRP2 Tax"],
        "netMrp2": row["Net MRP2"],
        "itemClass": row["Class"] or "",
        "mainItemName": row["MainItemName"] or "",
        "mainItemBarcode": row["MainItemBarcode"] or "",
        "isPrefixItem": bool(row["IsPrefixItem"]),
        "isMainItem": bool(row["IsMainItem"]),
        "isBatch": bool(row["Is Batch"]),
        "isNonStockItem": bool(row["IsNonStockItem"]),
        "isMainBundleItem": bool(row["IsMainBundleItem"]),
        "isBundleItem": bool(row["IsBundleItem"]),
        "excisePct": row["Excise%"] if row["Excise%"] is not None else 0.0,
        "allowSellingEdit": bool(row["Allow Selling Edit"]),
        "allowCostEdit": bool(row["Allow Cost Edit"]),
        "isHide": bool(row["IsHide"]),
        "isActive": bool(row["Is Active"]),
    })
    defaults = {
        "isKvi": False, "dailySales": None, "sales7d": None, "sales30d": None,
        "sales90d": None, "moq": 0, "openPoQty": 0, "expiryDays": None,
        "imageUrl": "", "imageSource": "", "imageConfidence": None, "competitorPrices": {},
    }
    for key, value in defaults.items():
        item.setdefault(key, value)
    return item


# ---------- database helpers ----------

def _conn(uri: str):
    return psycopg.connect(uri, connect_timeout=15, row_factory=dict_row)


def _chunks(values: list[Any], size: int = BATCH):
    for start in range(0, len(values), size):
        yield values[start:start + size]


def _fetch_row(conn, barcode: str) -> dict[str, Any] | None:
    found = conn.execute(
        f'select to_jsonb(x) as j from item_master x where x.{_q("Item Barcode")} = %s',
        (barcode,),
    ).fetchone()
    return found["j"] if found else None


def _refresh_extra(conn, leader_bc: str) -> None:
    kids = conn.execute(
        f'select {_q("Item Barcode")} as barcode, {_q("Unit")} as unit, {_q("CF")} as cf '
        f'from item_master where {_q("MainItemBarcode")} = %s '
        f'order by {_q("CF")}, {_q("Item Barcode")}',
        (leader_bc,),
    ).fetchall()
    extra = [
        {"barcode": k["barcode"], "unit": k["unit"] or "PCS",
         "conversionToBase": float(k["cf"]) if k["cf"] is not None else 1.0}
        for k in kids
    ]
    conn.execute(
        "update items set data = jsonb_set(data, '{extraBarcodes}', %s::jsonb), "
        "updated_at = now() where data->>'barcode' = %s",
        (Jsonb(extra), leader_bc),
    )


# ---------- import ----------

def prepare_sheet(raw: bytes, filename: str) -> dict[str, Any]:
    """Read, clean and group the sheet. Returns rows and a summary."""
    headers, table = read_table(raw, filename)
    mapping, extra = map_headers(headers)
    missing = [h for h in ("Item Barcode", "Item Name") if h not in mapping]
    if missing:
        raise ValueError("The file needs these columns: " + ", ".join(missing) + ".")
    rows = [r for r in clean_rows(table, mapping) if r["Item Barcode"] or r["Item Name"]]
    if not rows:
        raise ValueError("The file has no item rows.")
    warnings: list[str] = []
    unique_barcodes(rows, warnings)
    stats = assign_groups(rows, warnings)
    for row in rows:
        derive(row)
    return {
        "rows": rows,
        "stats": stats,
        "warnings": warnings[:50],
        "warning_count": len(warnings),
        "extra_columns": extra,
        "mapped": sorted(mapping.keys()),
        "missing_headers": [h for h in HEADERS if h not in mapping],
    }


def import_sheet(uri: str, raw: bytes, filename: str, mode: str = "replace") -> dict[str, Any]:
    """Write the whole sheet to `items` and `item_master`."""
    mode = "merge" if str(mode).lower() == "merge" else "replace"
    sheet = prepare_sheet(raw, filename)
    rows: list[dict[str, Any]] = sheet["rows"]
    kids: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        if row["MainItemBarcode"]:
            kids.setdefault(row["MainItemBarcode"], []).append(row)

    with _conn(uri) as conn:
        sync_on = False
        try:
            conn.execute("select set_config('stox.sync_apply', 'on', true)")
            sync_on = conn.execute(
                "select to_regclass('public.stox_sync_changes') as t").fetchone()["t"] is not None
        except Exception:
            sync_on = False
        if mode == "merge":
            existing_ids = {
                r["barcode"]: r["id"]
                for r in conn.execute(
                    "select id, data->>'barcode' as barcode from items").fetchall()
                if r["barcode"]
            }
        else:
            existing_ids = {}
            conn.execute("delete from items")
            conn.execute("delete from item_master")

        items_payload = [
            {"id": existing_ids.get(row["Item Barcode"]) or row["Item Barcode"],
             "data": item_from_row(row, children=kids.get(row["Item Barcode"]))}
            for row in rows
        ]
        for chunk in _chunks(items_payload):
            conn.execute(
                "insert into items (id, data, updated_at) "
                "select x.id, x.data, now() from jsonb_populate_recordset(null::items, %s::jsonb) as x "
                "on conflict (id) do update set data = excluded.data, updated_at = now()",
                (Jsonb(chunk),),
            )
        for chunk in _chunks(rows):
            conn.execute(item_master.UPSERT_MANY_SQL, (Jsonb(chunk),))
        if sync_on:
            conn.execute(
                "insert into stox_sync_changes (table_name, pk, op, row_data) "
                "values ('master', '{}'::jsonb, 'reload', '{}'::jsonb)")
    sync_worker.wake()
    return {
        "ok": True,
        "mode": mode,
        "saved": len(rows),
        **sheet["stats"],
        "warnings": sheet["warnings"],
        "warning_count": sheet["warning_count"],
        "extra_columns": sheet["extra_columns"],
        "missing_headers": sheet["missing_headers"],
        "queued": "reload" if sync_on else "",
    }


# ---------- reads for the UI ----------

def tree(uri: str) -> dict[str, Any]:
    """Counts for the category tree and the summary cards."""
    with _conn(uri) as conn:
        totals = conn.execute(
            f'select count(*)::int as barcodes, '
            f'count(*) filter (where coalesce({_q("MainItemBarcode")}, \'\') = \'\')::int as items, '
            f'count(*) filter (where {_q("IsMainItem")})::int as multi_items, '
            f'count(*) filter (where coalesce({_q("MainItemBarcode")}, \'\') <> \'\')::int as child_barcodes, '
            f'count(*) filter (where coalesce({_q("Stock")}, 0) < 0)::int as negative, '
            f'count(*) filter (where {_q("Cost")} is null or {_q("Selling")} is null)::int as no_price, '
            f'count(*) filter (where {_q("Is Active")} = false)::int as inactive '
            f'from item_master'
        ).fetchone()
        rows = conn.execute(
            f'select coalesce(nullif({_q("Category")}, \'\'), \'(No category)\') as category, '
            f'coalesce(nullif({_q("Group")}, \'\'), \'(No group)\') as grp, '
            f'coalesce(nullif({_q("Brand")}, \'\'), \'(No brand)\') as brand, '
            f'count(*)::int as barcodes, '
            f'count(*) filter (where coalesce({_q("MainItemBarcode")}, \'\') = \'\')::int as items '
            f'from item_master group by 1, 2, 3 order by 1, 2, 3'
        ).fetchall()
    return {"ok": True, "totals": totals, "tree": rows}


VIEWS = {
    "multi": f'm.{_q("IsMainItem")} = true',
    "single": f'm.{_q("IsMainItem")} = false',
    "negative": f'coalesce(m.{_q("Stock")}, 0) < 0',
    "no_cost": f'm.{_q("Cost")} is null',
    "no_price": f'm.{_q("Selling")} is null',
    "inactive": f'm.{_q("Is Active")} = false',
    "no_barcode": f'left(m.{_q("Item Barcode")}, 6) = \'NOBAR-\'',
}


def list_items(uri: str, q: str = "", category: str = "", group: str = "", brand: str = "",
               view: str = "all", page: int = 1, size: int = 50) -> dict[str, Any]:
    """One page of items. Each item carries its child barcodes."""
    q = (q or "").strip()
    like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    size = max(1, min(int(size or 50), 200))
    page = max(1, int(page or 1))
    lead = f'coalesce(nullif({_q("MainItemBarcode")}, \'\'), {_q("Item Barcode")})'
    filters = ["true"]
    params: dict[str, Any] = {"like": like, "limit": size, "offset": (page - 1) * size}
    if q:
        filters.append(
            f'({_q("Item Barcode")} ilike %(like)s or {_q("Item Name")} ilike %(like)s '
            f'or coalesce({_q("Item No")}, \'\') ilike %(like)s '
            f'or coalesce({_q("MainItemBarcode")}, \'\') ilike %(like)s)'
        )
    # "(No category)", "(No group)" and "(No brand)" match rows with a blank value.
    for col, value, token, key in (
        ("Category", category, "(No category)", "category"),
        ("Group", group, "(No group)", "group"),
        ("Brand", brand, "(No brand)", "brand"),
    ):
        if not value:
            continue
        if value == token:
            filters.append(f"coalesce({_q(col)}, '') = ''")
        else:
            filters.append(f"{_q(col)} = %({key})s")
            params[key] = value
    cond = " and ".join(filters)
    view_sql = VIEWS.get(view or "", "")
    with _conn(uri) as conn:
        total = conn.execute(
            f'with matched as (select * from item_master where {cond}) '
            f'select count(distinct {lead})::int as n from matched',
            params,
        ).fetchone()["n"]
        leaders = conn.execute(
            f'with matched as (select * from item_master where {cond}), '
            f'leaders as (select distinct {lead} as lead from matched) '
            f'select to_jsonb(m) as j from leaders l '
            f'join item_master m on m.{_q("Item Barcode")} = l.lead '
            + (f"where {view_sql} " if view_sql else "")
            + f'order by m.{_q("Item Name")}, m.{_q("Item Barcode")} '
            f'limit %(limit)s offset %(offset)s',
            params,
        ).fetchall()
        out = [{**r["j"], "children": []} for r in leaders]
        codes = [r["Item Barcode"] for r in out]
        if codes:
            kids = conn.execute(
                f'select to_jsonb(x) as j from item_master x '
                f'where x.{_q("MainItemBarcode")} = any(%s) '
                f'order by x.{_q("CF")}, x.{_q("Item Barcode")}',
                (codes,),
            ).fetchall()
            by_code = {r["Item Barcode"]: r for r in out}
            for kid in kids:
                parent = by_code.get(kid["j"].get("MainItemBarcode") or "")
                if parent is not None:
                    parent["children"].append(kid["j"])
    pages = max(1, math.ceil(total / size))
    return {"ok": True, "total": total, "page": page, "size": size, "pages": pages, "rows": out}


def detail(uri: str, barcode: str, item_no: str = "") -> dict[str, Any]:
    """One item with its main row and child barcodes."""
    barcode = _clean_barcode(barcode)
    with _conn(uri) as conn:
        row = _fetch_row(conn, barcode) if barcode else None
        if row is None and item_no:
            found = conn.execute(
                f'select to_jsonb(x) as j from item_master x where x.{_q("Item No")} = %s '
                f'and coalesce(x.{_q("MainItemBarcode")}, \'\') = \'\' limit 1',
                (item_no,),
            ).fetchone()
            row = found["j"] if found else None
        if row is None:
            return {"ok": False, "detail": "Item not found.", "main": None, "children": [],
                    "focus": ""}
        main_bc = row.get("MainItemBarcode") or ""
        focus = row["Item Barcode"]
        if main_bc and main_bc != focus:
            parent = _fetch_row(conn, main_bc)
            if parent is not None:
                row = parent
        kids = conn.execute(
            f'select to_jsonb(x) as j from item_master x '
            f'where x.{_q("MainItemBarcode")} = %s '
            f'order by x.{_q("CF")}, x.{_q("Item Barcode")}',
            (row["Item Barcode"],),
        ).fetchall()
    return {"ok": True, "main": row, "children": [k["j"] for k in kids], "focus": focus}


# ---------- edits ----------

def save_row(uri: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Save one row (main or child). Keeps `items` and `item_master` in step."""
    raw = payload.get("row")
    if not isinstance(raw, dict):
        raise ValueError("Send the row as an object.")
    row = clean_row_dict(raw)
    bc = row["Item Barcode"]
    if not bc:
        raise ValueError("Item Barcode is required.")
    if not row["Item Name"]:
        raise ValueError("Item Name is required.")
    original = _clean_barcode(payload.get("originalBarcode") or "")
    derive(row)

    with _conn(uri) as conn:
        existing = _fetch_row(conn, bc)
        if original and original != bc and existing is not None:
            raise ValueError(f"Barcode {bc} already belongs to another item.")
        old = _fetch_row(conn, original) if original else None

        main_bc = _clean_barcode(row["MainItemBarcode"])
        if main_bc == bc:
            main_bc = ""
        if main_bc:
            leader = _fetch_row(conn, main_bc)
            if leader is None:
                raise ValueError(f"Main barcode {main_bc} does not exist. Create the main item first.")
            row["MainItemBarcode"] = main_bc
            row["MainItemName"] = _clean_text(row["MainItemName"]) or leader["Item Name"]
            row["IsMainItem"] = False
        else:
            row["MainItemBarcode"] = ""
            row["MainItemName"] = ""
            kids_count = conn.execute(
                f'select count(*)::int as n from item_master where {_q("MainItemBarcode")} = %s',
                (bc,),
            ).fetchone()["n"]
            row["IsMainItem"] = kids_count > 0

        old_item = None
        for code in (original, bc):
            if not code:
                continue
            found = conn.execute(
                "select id, data from items where data->>'barcode' = %s limit 1", (code,)
            ).fetchone()
            if found:
                old_item = found
                break
        item_id = old_item["id"] if old_item else bc
        old_data = old_item["data"] if old_item and isinstance(old_item["data"], dict) else None

        # Rename: remove the old barcode row and move its children to the new barcode.
        if original and original != bc:
            conn.execute(f'delete from item_master where {_q("Item Barcode")} = %s', (original,))
            if old_item and item_id != bc:
                conn.execute("delete from items where id = %s", (old_item["id"],))
            conn.execute(
                f'update item_master set {_q("MainItemBarcode")} = %s, {_q("MainItemName")} = %s, '
                f'updated_at = now() where {_q("MainItemBarcode")} = %s',
                (bc, row["Item Name"], original),
            )
            conn.execute(
                "update items set data = jsonb_set(data, '{mainItemBarcode}', to_jsonb(%s::text)) "
                "|| jsonb_build_object('mainItemName', %s), updated_at = now() "
                "where data->>'mainItemBarcode' = %s",
                (bc, row["Item Name"], original),
            )

        conn.execute(item_master.UPSERT_MANY_SQL, (Jsonb([row]),))
        data = item_from_row(row, existing=old_data)
        data["id"] = item_id
        conn.execute(
            "insert into items (id, data, updated_at) values (%s, %s, now()) "
            "on conflict (id) do update set data = excluded.data, updated_at = now()",
            (item_id, Jsonb(data)),
        )

        if main_bc:
            conn.execute(
                f'update item_master set {_q("IsMainItem")} = true, updated_at = now() '
                f'where {_q("Item Barcode")} = %s and {_q("IsMainItem")} = false',
                (main_bc,),
            )
            conn.execute(
                "update items set data = data || '{\"isMainItem\": true}'::jsonb, updated_at = now() "
                "where data->>'barcode' = %s and coalesce(data->>'isMainItem', 'false') <> 'true'",
                (main_bc,),
            )
            _refresh_extra(conn, main_bc)
        else:
            # Leader (or single): keep the children's extra list in the item JSON current.
            _refresh_extra(conn, bc)
            old_main = _clean_barcode(old.get("MainItemBarcode") or "") if old else ""
            if old_main and old_main != main_bc:
                still = conn.execute(
                    f'select count(*)::int as n from item_master where {_q("MainItemBarcode")} = %s',
                    (old_main,),
                ).fetchone()["n"]
                if still == 0:
                    conn.execute(
                        f'update item_master set {_q("IsMainItem")} = false, updated_at = now() '
                        f'where {_q("Item Barcode")} = %s', (old_main,))
                    conn.execute(
                        "update items set data = data || '{\"isMainItem\": false}'::jsonb, "
                        "updated_at = now() where data->>'barcode' = %s", (old_main,))
                _refresh_extra(conn, old_main)
    sync_worker.wake()
    return {"ok": True, **detail(uri, bc)}


def delete_row(uri: str, barcode: str) -> dict[str, Any]:
    """Remove one barcode row. Children of a removed main row become single items."""
    bc = _clean_barcode(barcode)
    if not bc:
        raise ValueError("Barcode is required.")
    detached = 0
    with _conn(uri) as conn:
        row = _fetch_row(conn, bc)
        if row is None:
            return {"ok": False, "deleted": 0, "detail": "Item not found."}
        main_bc = _clean_barcode(row.get("MainItemBarcode") or "")
        conn.execute(f'delete from item_master where {_q("Item Barcode")} = %s', (bc,))
        conn.execute("delete from items where data->>'barcode' = %s", (bc,))
        if not main_bc:
            kids = conn.execute(
                f'update item_master set {_q("MainItemBarcode")} = null, {_q("MainItemName")} = null, '
                f'{_q("IsMainItem")} = false, updated_at = now() '
                f'where {_q("MainItemBarcode")} = %s returning {_q("Item Barcode")} as barcode',
                (bc,),
            ).fetchall()
            detached = len(kids)
            conn.execute(
                "update items set data = (data - 'mainItemBarcode' - 'mainItemName') "
                "|| '{\"isMainItem\": false, \"extraBarcodes\": []}'::jsonb, updated_at = now() "
                "where data->>'mainItemBarcode' = %s", (bc,))
        else:
            still = conn.execute(
                f'select count(*)::int as n from item_master where {_q("MainItemBarcode")} = %s',
                (main_bc,),
            ).fetchone()["n"]
            if still == 0:
                conn.execute(
                    f'update item_master set {_q("IsMainItem")} = false, updated_at = now() '
                    f'where {_q("Item Barcode")} = %s', (main_bc,))
                conn.execute(
                    "update items set data = data || '{\"isMainItem\": false}'::jsonb, "
                    "updated_at = now() where data->>'barcode' = %s", (main_bc,))
            _refresh_extra(conn, main_bc)
    sync_worker.wake()
    return {"ok": True, "deleted": 1, "detached": detached, "mainBarcode": main_bc}
