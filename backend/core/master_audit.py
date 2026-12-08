"""UI-independent master audit pipeline ported from views/master_audit.py."""
import io
import re
import pandas as pd

ALIASES = {
    "Item": ["item name", "item description", "description", "product name", "name", "item"],
    "Barcode": ["item barcode", "barcode", "bar code", "ean", "item code", "item no", "sku"],
    "Stock": ["stock", "current stock", "stock qty", "stock quantity", "qty", "quantity", "closing stock", "balance"],
    "Cost": ["cost", "cost price", "last cost", "wac", "weighted average cost", "purchase price", "unit cost"],
    "Selling price": ["net mrp", "lp price", "selling price", "sell price", "retail price", "mrp", "sale price"],
    "Category": ["class", "category", "department", "group", "item category"],
    "Pack / unit": ["pack qty", "packing", "pack", "unit", "uom"],
}

def norm(value):
    return re.sub(r"[^a-z0-9]+", " ", str(value).lower()).strip()

def detect(columns, aliases):
    index = {norm(column): column for column in columns}
    return next((index[norm(alias)] for alias in aliases if norm(alias) in index), None)

def number(series):
    values = series.astype(str).str.strip().str.replace(",", "", regex=False)
    values = values.str.replace(r"^\((.*)\)$", r"-\1", regex=True)
    values = values.str.replace(r"[^0-9.\-]", "", regex=True)
    return pd.to_numeric(values, errors="coerce")

def parse_csv(raw: bytes):
    errors = []
    for encoding in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            frame = pd.read_csv(io.BytesIO(raw), dtype=str, encoding=encoding, sep=",", engine="c", on_bad_lines="warn")
            if len(frame.columns) == 1:
                frame = pd.read_csv(io.BytesIO(raw), dtype=str, encoding=encoding, sep=None, engine="python", on_bad_lines="warn")
            return frame
        except Exception as exc:
            errors.append(f"{encoding}: {exc}")
    raise ValueError("Unable to parse CSV: " + " | ".join(errors))

def audit(raw: bytes, mapping_override: dict | None = None):
    source = parse_csv(raw)
    if source.empty:
        raise ValueError("This CSV contains no data rows.")
    auto = {name: detect(list(source.columns), aliases) for name, aliases in ALIASES.items()}
    mapping = {name: (mapping_override or {}).get(name, auto[name]) for name in ALIASES}
    for name, column in mapping.items():
        if column not in source.columns:
            mapping[name] = None
    if not mapping["Stock"]:
        raise ValueError("Map the Stock column to continue.")
    frame = pd.DataFrame(index=source.index)
    frame["Item"] = source[mapping["Item"]].fillna("").astype(str).str.strip() if mapping["Item"] else "(Item name unavailable)"
    frame["Barcode"] = source[mapping["Barcode"]].fillna("").astype(str).str.strip() if mapping["Barcode"] else ""
    frame["Stock"] = number(source[mapping["Stock"]])
    frame["Cost"] = number(source[mapping["Cost"]]) if mapping["Cost"] else float("nan")
    frame["Selling price"] = number(source[mapping["Selling price"]]) if mapping["Selling price"] else float("nan")
    frame["Category"] = source[mapping["Category"]].fillna("Uncategorised").astype(str).str.strip() if mapping["Category"] else "Uncategorised"
    frame["Category"] = frame["Category"].replace("", "Uncategorised")
    frame["Pack / unit"] = source[mapping["Pack / unit"]].fillna("").astype(str) if mapping["Pack / unit"] else ""
    frame["Gross profit / unit"] = frame["Selling price"] - frame["Cost"]
    frame["Gross margin %"] = frame["Gross profit / unit"] / frame["Selling price"].where(frame["Selling price"] != 0) * 100
    frame["Negative stock"] = frame["Stock"] < 0
    frame["Below cost"] = frame["Cost"].notna() & frame["Selling price"].notna() & (frame["Cost"] > 0) & (frame["Selling price"] < frame["Cost"])
    frame["Missing cost"] = frame["Cost"].isna() | (frame["Cost"] <= 0) if mapping["Cost"] else True
    frame["Missing selling price"] = frame["Selling price"].isna() | (frame["Selling price"] <= 0) if mapping["Selling price"] else True
    frame["Duplicate barcode"] = frame["Barcode"].ne("") & frame["Barcode"].duplicated(keep=False)
    issue_flags = [
        (frame["Negative stock"], "Negative stock"),
        (frame["Below cost"], "Selling below cost"),
        (frame["Missing cost"], "Missing / zero cost"),
        (frame["Missing selling price"], "Missing / zero selling price"),
        (frame["Duplicate barcode"], "Duplicate barcode"),
    ]
    frame["Issues"] = ["; ".join(label for mask, label in issue_flags if bool(mask.iloc[i])) or "No detected issue" for i in range(len(frame))]
    frame["Status"] = [
        "Critical" if n or b else "Investigate" if mc or mp or dup else "Healthy"
        for n,b,mc,mp,dup in zip(frame["Negative stock"],frame["Below cost"],frame["Missing cost"],frame["Missing selling price"],frame["Duplicate barcode"])
    ]
    frame["Suggested action"] = [
        "Investigate stock ledger / physical count" if n else
        "Review selling price or cost" if b else
        "Verify cost in master data" if mc else
        "Verify selling price in master data" if mp else
        "Check duplicate barcode records" if dup else "No action flagged"
        for n,b,mc,mp,dup in zip(frame["Negative stock"],frame["Below cost"],frame["Missing cost"],frame["Missing selling price"],frame["Duplicate barcode"])
    ]
    negative = frame[frame["Negative stock"]]
    below = frame[frame["Below cost"]]
    issues = frame[frame["Missing cost"] | frame["Missing selling price"] | frame["Duplicate barcode"]]
    healthy = frame[frame["Status"] == "Healthy"]
    summary = {
        "total_rows": int(len(frame)), "negative_stock": int(len(negative)),
        "below_cost": int(len(below)), "data_issues": int(len(issues)),
        "healthy": int(len(healthy)), "missing_cost": int(frame["Missing cost"].sum()),
        "missing_selling_price": int(frame["Missing selling price"].sum()),
        "duplicate_barcodes": int(frame["Duplicate barcode"].sum()),
        "below_cost_gap": round(float((below["Cost"] - below["Selling price"]).sum()), 2) if len(below) else 0.0,
    }
    return frame, mapping, summary

def to_xlsx(frame: pd.DataFrame) -> bytes:
    out = io.BytesIO()
    with pd.ExcelWriter(out, engine="openpyxl") as writer:
        frame.to_excel(writer, index=False, sheet_name="Audit")
        ws = writer.sheets["Audit"]
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        for cells in ws.columns:
            ws.column_dimensions[cells[0].column_letter].width = min(48, max(12, max(len(str(cell.value or "")) for cell in cells) + 2))
    return out.getvalue()
