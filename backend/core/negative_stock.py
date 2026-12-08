"""
Negative Stock Adjustment Tool - Shams Al Madina
Streamlit app.  Run locally:  streamlit run app.py
"""

import io
import math
import re
from collections import defaultdict
from dataclasses import dataclass

import altair as alt
import pandas as pd
import streamlit as st


from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

# ---- currency symbol -------------------------------------------------
# The Emirati dirham sign is U+20C3, accepted for Unicode 18.0 (Sept 2026).
# Most systems do not carry the glyph yet, so it renders as an empty box
# unless a font supplying it is loaded. Options:
#   "AED"      always safe, works everywhere including Excel
#   "\u20C3"   the new sign — needs DIRHAM_FONT_CSS below, and even then
#              Streamlit's data grid may not pick the font up
#   "\u062F.\u0625"  the Arabic د.إ, renders on any Arabic-capable font
AED = "AED"

# Paste a font URL here to load the glyph (e.g. the `dirham` npm package on a
# CDN). Leave empty to skip. Check it renders before switching AED above —
# a missing font shows a box, which is worse than the letters.
DIRHAM_FONT_URL = ""

# Official Emirati dirham sign, from the UAE design system. Inline SVG, so it
# inherits the surrounding text colour and needs no font or image file.
DIRHAM_SVG_PATH = (
    "M 7.0625 0.0820312 C 7.097656 0.128906 7.273438 0.347656 7.441406 0.554688 C 8.664062 2.019531 9.585938 4.402344 10.078125 7.402344 C 10.40625 9.375 10.425781 9.992188 10.425781 17.507812 L 10.425781 24.507812 L 7.078125 24.507812 C 4.023438 24.507812 3.671875 24.492188 3.070312 24.371094 C 2.128906 24.171875 1.152344 23.632812 0.496094 22.9375 C -0.0234375 22.382812 -0.0078125 22.351562 0.0234375 24.035156 C 0.0625 25.425781 0.078125 25.578125 0.28125 26.335938 C 0.601562 27.535156 1.039062 28.425781 1.703125 29.222656 C 2.609375 30.316406 3.527344 30.929688 4.839844 31.339844 C 5.121094 31.417969 5.710938 31.453125 7.808594 31.46875 L 10.425781 31.507812 L 10.425781 38.484375 L 6.734375 38.460938 L 3.03125 38.4375 L 2.390625 38.179688 C 1.632812 37.871094 1.289062 37.648438 0.542969 36.980469 L 0 36.488281 L 0.03125 38.023438 C 0.0703125 39.449219 0.078125 39.609375 0.28125 40.335938 C 0.976562 42.894531 2.65625 44.71875 4.871094 45.316406 C 5.425781 45.46875 5.640625 45.476562 7.953125 45.507812 L 10.425781 45.539062 L 10.425781 52.75 C 10.425781 57.101562 10.398438 60.3125 10.359375 60.859375 C 10.320312 61.359375 10.191406 62.292969 10.078125 62.945312 C 9.558594 65.945312 8.625 68.207031 7.28125 69.671875 L 7.007812 69.96875 L 20.535156 69.96875 C 28.625 69.96875 34.671875 69.9375 35.558594 69.894531 C 37.121094 69.816406 40.601562 69.46875 41.382812 69.300781 C 41.632812 69.25 42.097656 69.179688 42.398438 69.132812 C 43.046875 69.035156 44.121094 68.808594 45.664062 68.414062 C 47.839844 67.867188 49.824219 67.183594 51.769531 66.316406 C 52.375 66.042969 54.121094 65.148438 54.585938 64.867188 C 54.832031 64.722656 55.128906 64.542969 55.238281 64.488281 C 55.550781 64.320312 56.070312 63.980469 56.832031 63.433594 C 57.207031 63.160156 57.585938 62.894531 57.664062 62.839844 C 58 62.613281 59.160156 61.640625 59.6875 61.148438 C 61.695312 59.289062 63.375 57.222656 64.679688 55.011719 C 64.863281 54.6875 65.105469 54.285156 65.207031 54.117188 C 65.472656 53.667969 66.558594 51.414062 66.664062 51.074219 C 66.710938 50.921875 66.777344 50.761719 66.808594 50.730469 C 67.015625 50.457031 68.214844 46.660156 68.359375 45.828125 C 68.40625 45.5625 68.433594 45.523438 68.632812 45.484375 C 68.761719 45.460938 70.625 45.460938 72.777344 45.476562 C 77.078125 45.507812 77.078125 45.507812 78.03125 45.949219 C 78.566406 46.199219 78.726562 46.3125 79.320312 46.851562 C 80.097656 47.550781 80.023438 47.664062 79.976562 45.910156 C 79.945312 44.878906 79.902344 44.246094 79.832031 43.988281 C 79.558594 42.996094 79.496094 42.789062 79.257812 42.289062 C 78.472656 40.566406 77.160156 39.335938 75.480469 38.75 L 74.824219 38.507812 L 72.152344 38.476562 L 69.488281 38.4375 L 69.519531 37.496094 C 69.550781 36.253906 69.550781 33.800781 69.511719 32.539062 L 69.480469 31.523438 L 73.046875 31.507812 C 76.105469 31.492188 76.671875 31.507812 77.007812 31.597656 C 78.015625 31.878906 78.695312 32.265625 79.527344 33.027344 L 79.992188 33.464844 L 79.992188 32.273438 C 79.992188 30.855469 79.921875 30.230469 79.632812 29.296875 C 79.0625 27.40625 77.945312 25.996094 76.34375 25.128906 C 75.304688 24.5625 75.238281 24.546875 71.664062 24.523438 C 69.566406 24.507812 68.472656 24.476562 68.414062 24.425781 C 68.367188 24.378906 68.328125 24.300781 68.328125 24.234375 C 68.328125 24.171875 68.207031 23.664062 68.046875 23.117188 C 66.175781 16.460938 62.679688 11.175781 57.566406 7.257812 C 56.871094 6.71875 55.167969 5.582031 54.480469 5.199219 C 54.214844 5.042969 53.929688 4.882812 53.855469 4.835938 C 53.519531 4.652344 51.59375 3.699219 51.113281 3.5 C 50.824219 3.371094 50.449219 3.210938 50.28125 3.144531 C 47.457031 1.914062 42.71875 0.75 39.105469 0.386719 C 38.511719 0.328125 37.726562 0.242188 37.367188 0.210938 C 35.734375 0.0234375 33.472656 0 20.617188 0 C 9.753906 0 7.023438 0.0234375 7.0625 0.0820312 Z M 33.519531 3.5625 C 36.222656 3.726562 37.886719 3.933594 39.832031 4.410156 C 45.769531 5.824219 49.945312 8.820312 52.976562 13.824219 C 53.257812 14.289062 54.441406 16.71875 54.617188 17.210938 C 55.457031 19.488281 55.863281 20.839844 56.222656 22.625 C 56.3125 23.058594 56.433594 23.640625 56.488281 23.914062 C 56.542969 24.179688 56.566406 24.425781 56.542969 24.453125 C 56.503906 24.484375 48.472656 24.5 38.679688 24.492188 L 20.878906 24.476562 L 20.855469 14.136719 C 20.847656 8.457031 20.855469 3.734375 20.878906 3.644531 L 20.910156 3.492188 L 26.601562 3.492188 C 29.71875 3.492188 32.839844 3.523438 33.519531 3.5625 Z M 57.320312 31.75 C 57.375 32.09375 57.375 37.96875 57.320312 38.257812 L 57.273438 38.476562 L 39.070312 38.460938 L 20.878906 38.4375 L 20.863281 35.023438 C 20.847656 33.148438 20.863281 31.589844 20.878906 31.554688 C 20.902344 31.515625 28.65625 31.492188 39.097656 31.492188 L 57.273438 31.492188 Z M 56.503906 45.5625 C 56.542969 45.683594 56.351562 46.675781 55.960938 48.285156 C 55.511719 50.09375 54.902344 51.921875 54.289062 53.273438 C 53.984375 53.964844 53.222656 55.460938 53.039062 55.742188 C 52.953125 55.871094 52.695312 56.28125 52.472656 56.644531 C 51.03125 58.914062 48.976562 60.980469 46.632812 62.507812 C 45.777344 63.054688 44.015625 63.988281 43.542969 64.132812 C 43.449219 64.160156 43.34375 64.207031 43.304688 64.238281 C 43.246094 64.289062 42.519531 64.5625 41.671875 64.867188 C 40.113281 65.421875 37.144531 66.023438 34.761719 66.273438 C 33.214844 66.425781 32.96875 66.4375 27.023438 66.4375 L 20.871094 66.4375 L 20.871094 45.554688 L 38.542969 45.523438 C 48.265625 45.507812 56.273438 45.484375 56.335938 45.46875 C 56.40625 45.460938 56.480469 45.507812 56.503906 45.5625 Z M 56.503906 45.5625"
)

# ==================== house settings ====================
COMPANY = "AL MADINA HYPERMARKET"
BRANCH = "SHAMS AL MADINA HYPERMARKET LLC"
COST_DP = 7
PAIRS_PER_FILE = 11       # 11 pairs = 22 rows per sheet
BLANK_PAD = True          # pad each sheet out to PAIRS_PER_FILE ruled rows

THIN = Side(style="thin")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
GREY = PatternFill("solid", fgColor="BFBFBF")
DARK = PatternFill("solid", fgColor="808080")
WHITE_BOLD = Font(bold=True, color="FFFFFF")
CENTER = Alignment(horizontal="center", vertical="center")
HEADERS = ["SL NO", "OUTER BARCODE", "SINGLE BARCODE", "DESCRIPTION",
           "UNIT", "QTY", "COST", "VALUE"]
WIDTHS = [8, 20, 20, 52, 9, 11, 12, 13]
RED = PatternFill("solid", fgColor="C00000")
RED_FONT = Font(bold=True, color="C00000")
TEXT_FMT = "@"

NOISE = re.compile(r"[^A-Z0-9 ]+")
MULT = re.compile(
    r"\b(?:X\s?(\d{1,3})|(\d{1,3})\s?X|(\d{1,3})\s?PCS|TWIN|COMBO|SET|PK|PACK"
    r"|OFFER|OFR|SPCL|OTR|CTN|CARTON|BOX|BUNDLE|DZN|DOZEN)\b",
    re.I,
)
SIZE = re.compile(r"\b\d+(?:\.\d+)?\s?(?:GM|G|KG|ML|LTR|L)\b", re.I)



XLSX_MIME = ("application/vnd.openxmlformats-officedocument"
             ".spreadsheetml.sheet")


# ==================== icons ====================
# Lucide icons, inlined. Only usable where Streamlit renders raw HTML (the
# tiles and stat cards). Navigation, tabs and buttons only accept emoji or
# Material icons, so those use :material/…: — the rounded style is a close
# visual match to Lucide.
LUCIDE = {
    "folder-open": "<path d=\"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2\" />",
    "pen-line": "<path d=\"M13 21h8\" /> <path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\" />",
    "settings-2": "<path d=\"M14 17H5\" /> <path d=\"M19 7h-9\" /> <circle cx=\"17\" cy=\"17\" r=\"3\" /> <circle cx=\"7\" cy=\"7\" r=\"3\" />",
    "save": "<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\" /> <path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\" /> <path d=\"M7 3v4a1 1 0 0 0 1 1h7\" />"
}


def lucide(name, size=26, colour="currentColor", stroke=1.8):
    inner = LUCIDE.get(name, "")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" '
            f'height="{size}" viewBox="0 0 24 24" fill="none" '
            f'stroke="{colour}" stroke-width="{stroke}" stroke-linecap="round" '
            f'stroke-linejoin="round" style="flex-shrink:0">{inner}</svg>')


# ==================== display helpers ====================



def dirham_svg(height_em=0.82):
    """Inline SVG for the dirham sign. fill=currentColor, so it takes the
    colour of whatever text it sits in — red on negatives, green on positives."""
    return (f'<svg viewBox="0 0 80 70" height="{height_em}em" '
            f'style="vertical-align:-0.04em;margin-right:0.22em" '
            f'xmlns="http://www.w3.org/2000/svg" role="img" aria-label="AED">'
            f'<path fill="currentColor" d="{DIRHAM_SVG_PATH}"/></svg>')


def money_html(x, dp=2, colour=True):
    """Money with the real symbol, for places that render HTML."""
    try:
        v = float(x)
    except (TypeError, ValueError):
        return ""
    col = ("#ff6b6b" if v < 0 else "#2eb872" if v > 0 else "#9aa0a6") \
        if colour else "inherit"
    return (f'<span style="color:{col};white-space:nowrap">'
            f'{dirham_svg()}{v:,.{dp}f}</span>')


def stat_card(label, value_html, sub=""):
    return (f'<div style="padding:.7rem .9rem;border:1px solid rgba(250,250,250,.2);'
            f'border-radius:.5rem;background:rgba(250,250,250,.03)">'
            f'<div style="font-size:.78rem;opacity:.65;margin-bottom:.25rem">{label}</div>'
            f'<div style="font-size:1.5rem;font-weight:600;line-height:1.2">{value_html}</div>'
            f'<div style="font-size:.75rem;opacity:.55;margin-top:.15rem">{sub}</div></div>')


def money(x, dp=2, sign=False):
    """AED 1,234.56 — negatives keep their minus sign."""
    try:
        v = float(x)
    except (TypeError, ValueError):
        return ""
    s = f"{v:+,.{dp}f}" if sign else f"{v:,.{dp}f}"
    return f"{AED} {s}"


def colour_money(df, cols):
    """Red for negative, green for positive, grey for zero."""
    def style(v):
        try:
            v = float(v)
        except (TypeError, ValueError):
            return ""
        if v < 0:
            return "color: #ff6b6b; font-weight: 600"
        if v > 0:
            return "color: #2eb872; font-weight: 600"
        return "color: #888"
    live = [c for c in cols if c in df.columns]
    return df.style.map(style, subset=live) if live else df.style


# ==================== parsing ====================
def load_master(raw: bytes) -> pd.DataFrame:
    want = ["Item Barcode", "Item No", "Item Name", "Stock", "Cost", "WAC",
            "Net MRP", "LP Price", "Is Active", "Class", "Category", "Group", "Brand",
            "Pack Qty", "Packing", "IsBundleItem"]
    # NB iTrade naming: masterlist "Class" is what the banded negative
    # report calls a category (GROCERY FOOD, GARMENTS…). Masterlist
    # "Category" is a coarser level above it (SUPERMARKET, LIFESTYLE…).
    # is used to categorise flat negative reports that have no bands
    head = pd.read_csv(io.BytesIO(raw), dtype=str, encoding="latin-1", nrows=0)
    use = [c for c in want if c in head.columns]
    m = pd.read_csv(io.BytesIO(raw), dtype=str, encoding="latin-1", usecols=use)
    m["Item Barcode"] = m["Item Barcode"].astype(str).str.strip()
    for src, dst in (("Stock", "stock"), ("Cost", "last_cost"), ("WAC", "wac")):
        m[dst] = (
            pd.to_numeric(m[src].astype(str).str.replace(",", "", regex=False),
                          errors="coerce").fillna(0)
            if src in m.columns else 0.0
        )
    # The supplied iTrade master export may have LP Price but no Net MRP.
    price_src = None
    if "Net MRP" in m.columns and pd.to_numeric(
        m["Net MRP"].astype(str).str.replace(",", "", regex=False), errors="coerce"
    ).fillna(0).gt(0).any():
        price_src = "Net MRP"
    elif "LP Price" in m.columns:
        price_src = "LP Price"
    elif "Net MRP" in m.columns:
        price_src = "Net MRP"
    m["mrp"] = (
        pd.to_numeric(m[price_src].astype(str).str.replace(",", "", regex=False),
                      errors="coerce").fillna(0)
        if price_src else 0.0
    )
    # iTrade values stock at the higher of last cost and weighted average.
    # Break at the lower figure and the adjustment under-clears the value.
    m["cost"] = m[["last_cost", "wac"]].max(axis=1)
    if "Is Active" not in m.columns:
        m["Is Active"] = "Checked"
    return m.drop_duplicates("Item Barcode").reset_index(drop=True)


def inspect_negatives(raw: bytes):
    """Return every sheet name and a preview grid, so the header row can be
    found automatically or picked by hand."""
    xls = pd.ExcelFile(io.BytesIO(raw))
    return xls.sheet_names


CODE_KEYS = ["itemcode", "item code", "barcode", "code", "single barcode",
             "itembarcode", "item barcode", "sku"]
NAME_KEYS = ["item name", "itemname", "description", "item description",
             "particulars", "product", "name"]
QTY_KEYS = ["quantity", "qty", "stock qty", "stockqty", "balance qty",
            "closing qty", "stock", "balance"]
VAL_KEYS = ["stock value", "value", "stockvalue", "amount", "net value",
            "total value"]
SP_KEYS = ["selling price", "sellingprice", "sale price", "mrp", "retail",
           "price"]
CST_KEYS = ["cost", "cost price", "costprice", "unit cost", "avg cost"]


def _norm(x):
    return re.sub(r"[^a-z0-9 ]", "", str(x).strip().lower())


def _match(cols, keys):
    n = [_norm(c) for c in cols]
    for k in keys:                       # exact first
        if k in n:
            return cols[n.index(k)]
    for k in keys:                       # then contains
        for i, c in enumerate(n):
            if k in c:
                return cols[i]
    return None


def detect_header(raw: bytes, sheet):
    """Scan the first 40 rows for the row that looks like a header."""
    grid = pd.read_excel(io.BytesIO(raw), sheet_name=sheet, header=None,
                         dtype=str, nrows=40)
    best, best_score = None, 0
    for i in range(len(grid)):
        cells = [c for c in grid.iloc[i].tolist() if str(c) != "nan"]
        if len(cells) < 3:
            continue
        # code + qty is the minimum. Name is a bonus — it can be joined in
        # from the masterlist by barcode when the export leaves it out.
        essential = (bool(_match(cells, CODE_KEYS))
                     + bool(_match(cells, QTY_KEYS)))
        score = essential * 2 + bool(_match(cells, NAME_KEYS))
        if essential == 2 and score > best_score:
            best, best_score = i, score
    return best, best_score, grid


def load_negatives(raw: bytes, sheet=0, header_row=None, mapping=None) -> pd.DataFrame:
    if header_row is None:
        header_row, score, _ = detect_header(raw, sheet)
        if header_row is None or score < 4:      # 4 = code + qty both found
            raise ValueError("HEADER_NOT_FOUND")
    t = pd.read_excel(io.BytesIO(raw), sheet_name=sheet, header=header_row,
                      dtype=str).dropna(axis=1, how="all")
    cols = list(t.columns)
    mapping = mapping or {}
    c_code = mapping.get("code") or _match(cols, CODE_KEYS)
    c_name = mapping.get("name") or _match(cols, NAME_KEYS)   # may be absent
    c_qty = mapping.get("qty") or _match(cols, QTY_KEYS)
    if not (c_code and c_qty):
        raise ValueError(f"MISSING_COLUMNS:{cols}")
    c_grp = _match(cols, ["group name", "sub group", "subgroup"])
    c_val = mapping.get("val") or _match(cols, VAL_KEYS)
    c_sp = mapping.get("sp") or _match(cols, SP_KEYS)
    c_cost = mapping.get("cost") or _match(cols, CST_KEYS)

    def num(col):
        if col and col in t.columns:
            return pd.to_numeric(
                t[col].astype(str).str.replace(",", "", regex=False)
                .str.replace("\u2212", "-", regex=False), errors="coerce")
        return pd.Series([float("nan")] * len(t), index=t.index)

    t["qty"] = num(c_qty)
    t["val"] = num(c_val)
    t["sp"] = num(c_sp)
    t["cost"] = num(c_cost)
    if t["val"].isna().all():
        t["val"] = t["qty"] * t["cost"]

    grp = cat = None
    rows = []
    for r in t.to_dict("records"):
        code = str(r.get(c_code, "")).strip()
        name = (str(r.get(c_name, "")).strip() if c_name else "")
        if name in ("nan", "None"):
            name = ""
        if code in ("", "nan", "None"):
            continue

        if c_name:
            is_item = name != ""
        else:
            # no description column — a category band is a non-numeric code
            is_item = bool(re.fullmatch(r"[A-Za-z0-9\-_/]*\d[A-Za-z0-9\-_/]*",
                                        code))

        if not is_item:
            if code in ("Stock", "Non Stock"):
                grp = code
            else:
                cat = code
            continue

        r["group"] = grp or "STOCK"
        r["category"] = cat or "UNCATEGORISED"
        # flat reports (no category bands) carry a Group Name per row instead
        r["subgroup"] = (str(r.get(c_grp, "")).strip() if c_grp else "")
        r["Item Name"] = name
        r["bc"] = code
        rows.append(r)
    d = pd.DataFrame(rows)
    if d.empty:
        raise ValueError("NO_ROWS")
    d = d[d["qty"] < 0].reset_index(drop=True)
    if d.empty:
        raise ValueError("NO_NEGATIVES")
    d["val"] = d["val"].fillna(0)
    return d



# ==================== barcode variants ====================
# iTrade holds the same product under 070177178017 and 70177178017, and the
# POS accepts both. Stripping zeros blindly is not safe though: in this
# masterlist 01234 is a tailoring charge and 1234 is a ball needle. So a
# variant is only accepted when it resolves to exactly one item.

def bc_variants(code):
    """The forms a barcode might be stored under, most specific first."""
    c = str(code).strip()
    if not c:
        return []
    out = [c]
    bare = c.lstrip("0")
    if bare and bare != c:
        out.append(bare)
    for width in (12, 13, 14):
        if len(bare) < width:
            padded = bare.zfill(width)
            if padded != c:
                out.append(padded)
    return list(dict.fromkeys(out))


def resolve_bc(code, index):
    """Find code in index, trying zero variants. Returns (found, note).
    A variant that matches more than one item is refused."""
    c = str(code).strip()
    if c in index:
        return c, ""
    hits = [v for v in bc_variants(c)[1:] if v in index]
    if len(hits) == 1:
        return hits[0], f"matched {hits[0]} (leading zeros differ)"
    if len(hits) > 1:
        return None, f"ambiguous: {', '.join(hits)}"
    return None, ""


def duplicate_barcodes(master: pd.DataFrame) -> pd.DataFrame:
    """Items held twice under zero-variant barcodes. Same product duplicated
    is itself a cause of negative stock — sales hit one code, receipts the
    other."""
    m = master[["Item Barcode", "Item Name", "stock", "cost"]].copy()
    m["canon"] = m["Item Barcode"].astype(str).str.strip().str.lstrip("0")
    m = m[m["canon"] != ""]
    grp = m.groupby("canon").filter(lambda g: g["Item Barcode"].nunique() > 1)
    if not len(grp):
        return pd.DataFrame()
    rows = []
    for canon, g in grp.groupby("canon"):
        names = g["Item Name"].astype(str).str.upper().str.replace(
            r"[^A-Z0-9]", "", regex=True)
        a = set(names.iloc[0])
        overlap = min(
            len(a & set(n)) / max(len(a | set(n)), 1) for n in names[1:])
        rows.append({
            "Canonical": canon,
            "Barcodes": " / ".join(g["Item Barcode"].astype(str)),
            "Items": " / ".join(g["Item Name"].astype(str)),
            "Stock": " / ".join(f"{v:g}" for v in g["stock"]),
            "Total stock": float(g["stock"].sum()),
            "Likely same product": overlap > 0.7,
        })
    return pd.DataFrame(rows).sort_values("Likely same product",
                                          ascending=False)



def cost_drift(derived, code, own_pair):
    """Compare derived single-item cost with the closer of last cost and WAC."""
    try:
        derived = float(derived)
    except (TypeError, ValueError):
        return None
    if not derived:
        return None
    costs = []
    for value in own_pair.get(code, ()):
        try:
            value = float(value)
        except (TypeError, ValueError):
            continue
        if value > 0:
            costs.append(value)
    if not costs:
        return None
    return round(min(((derived - value) / value * 100 for value in costs), key=abs), 1)


# ==================== matching v3 ====================
# Similarity proposes candidates; adjustment output still requires review.
from .matching_engine import find_breaks as _find_breaks_v3
from .matching_engine import find_swaps as _find_swaps_v3


def find_breaks(m: pd.DataFrame, d: pd.DataFrame, threshold: float,
                skip_combo: bool = True):
    return _find_breaks_v3(m, d, threshold, skip_combo)


def find_swaps(m: pd.DataFrame, d: pd.DataFrame, lo: float, hi: float,
               price_tol: float) -> pd.DataFrame:
    return _find_swaps_v3(m, d, lo, hi, price_tol)


# ==================== sheet writer ====================
@dataclass
class Line:
    par_bc: str; par_desc: str; par_unit: str; par_qty: float; par_cost: float
    sng_bc: str; sng_desc: str; sng_unit: str; conv: float

    def rows(self):
        oq = -abs(float(self.par_qty))
        sq = round(abs(oq) * self.conv, 3)
        sc = round(float(self.par_cost) / self.conv, COST_DP)
        ov = round(oq * float(self.par_cost), 2)
        sv = round(sq * sc, 2)
        if round(ov + sv, 2) != 0:
            sv = round(-ov, 2)
        return [(self.par_bc, self.par_desc, self.par_unit, oq, self.par_cost, ov),
                (self.sng_bc, self.sng_desc, self.sng_unit, sq, sc, sv)]


def write_adjustment(ws, lines, remarks, date_str, prepared, checked, verified,
                     live=True):
    ncol = len(HEADERS); last = get_column_letter(ncol)
    for i, w in enumerate(WIDTHS, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    ws.merge_cells(f"A1:{last}1"); ws["A1"] = COMPANY
    ws["A1"].font = Font(size=14, bold=True, color="C00000")
    ws["A1"].alignment = CENTER
    ws.merge_cells(f"A2:{last}2"); ws["A2"] = "ADJUSTMENT"
    ws["A2"].font = Font(size=14, bold=True, color="C00000")
    ws["A2"].alignment = CENTER

    ws["A3"] = "BRANCH"; ws["A3"].fill = RED; ws["A3"].font = WHITE_BOLD
    ws["A3"].alignment = CENTER
    ws.merge_cells(f"B3:{last}3"); ws["B3"] = BRANCH
    ws["B3"].font = Font(size=12, bold=True)

    ws["A4"] = "Remarks"; ws["A4"].fill = RED; ws["A4"].font = WHITE_BOLD
    ws["A4"].alignment = CENTER
    ws.merge_cells("B4:F4"); ws["B4"] = remarks; ws["B4"].font = Font(bold=True)
    ws.merge_cells(f"G4:{last}4"); ws["G4"] = f"Date : {date_str}"
    ws["G4"].font = Font(bold=True)
    ws["G4"].alignment = Alignment(horizontal="right")
    for c in range(1, ncol + 1):
        for r in (3, 4):
            ws.cell(row=r, column=c).border = BOX

    for c, h in enumerate(HEADERS, start=1):
        cell = ws.cell(row=6, column=c, value=h)
        cell.fill = RED; cell.font = WHITE_BOLD
        cell.alignment = CENTER; cell.border = BOX

    row = 7; first = row
    if live:
        h = ws.cell(row=6, column=10, value="CONV")
        h.fill = RED; h.font = WHITE_BOLD; h.alignment = CENTER
        ws.column_dimensions["J"].width = 8

    def rule(r):
        for c in range(1, ncol + 1):
            ws.cell(row=r, column=c).border = BOX
        ws.cell(row=r, column=2).number_format = TEXT_FMT
        ws.cell(row=r, column=3).number_format = TEXT_FMT
        ws.cell(row=r, column=5).alignment = CENTER
        ws.cell(row=r, column=6).number_format = "0.###"
        ws.cell(row=r, column=7).number_format = "0.#######"
        ws.cell(row=r, column=8).number_format = "0.00"

    sl = 0
    for ln in lines:
        sl += 1
        start = row
        (obc, odesc, ounit, oqty, ocost, oval), \
            (sbc, sdesc, sunit, sqty, scost, sval) = ln.rows()
        # outer row - barcode in the OUTER column only
        ws.cell(row=row, column=2, value=str(obc))
        ws.cell(row=row, column=4, value=odesc)
        ws.cell(row=row, column=5, value="OFR" if ln.conv != 1 else ounit)
        ws.cell(row=row, column=6, value=oqty)
        ws.cell(row=row, column=7, value=ocost)
        orow = row
        ws.cell(row=row, column=8,
                value=f"=ROUND(F{orow}*G{orow},2)" if live else oval)
        rule(row); row += 1
        # single row - barcode in the SINGLE column only
        ws.cell(row=row, column=3, value=str(sbc))
        ws.cell(row=row, column=4, value=sdesc)
        ws.cell(row=row, column=5, value=sunit)
        cv = ln.conv
        if live:
            # conv lives in its own cell (column J, outside the print area) so a
            # wrong pack size is a number to fix, not a formula to rewrite.
            ws.cell(row=orow, column=10, value=cv).number_format = "0.####"
            ws.cell(row=row, column=6, value=f"=ROUND(ABS(F{orow})*J{orow},3)")
            ws.cell(row=row, column=7, value=f"=IF(J{orow}=0,0,ROUND(G{orow}/J{orow},7))")
            ws.cell(row=row, column=8, value=f"=-ROUND(F{orow}*G{orow},2)")
        else:
            ws.cell(row=row, column=6, value=sqty)
            ws.cell(row=row, column=7, value=scost)
            ws.cell(row=row, column=8, value=sval)
        rule(row); row += 1
        ws.merge_cells(start_row=start, start_column=1, end_row=row - 1, end_column=1)
        c = ws.cell(row=start, column=1, value=sl)
        c.alignment = CENTER; c.border = BOX

    # pad out with ruled empty pairs so the printed sheet always looks the same
    if BLANK_PAD:
        while sl < PAIRS_PER_FILE:
            sl += 1
            start = row
            for _ in range(2):
                ws.cell(row=row, column=8,
                        value=f"=IF(F{row}=\"\",0,ROUND(F{row}*G{row},2))")
                rule(row); row += 1
            ws.merge_cells(start_row=start, start_column=1,
                           end_row=row - 1, end_column=1)
            c = ws.cell(row=start, column=1, value=sl)
            c.alignment = CENTER; c.border = BOX

    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=7)
    t = ws.cell(row=row, column=1, value="TOTAL")
    t.font = Font(bold=True); t.alignment = Alignment(horizontal="right")
    tv = ws.cell(row=row, column=8, value=f"=ROUND(SUM(H{first}:H{row-1}),2)")
    tv.font = Font(bold=True); tv.number_format = "0.00"; tv.border = BOX
    for c in range(1, ncol + 1):
        ws.cell(row=row, column=c).border = BOX

    row += 1
    ws.cell(row=row, column=1, value="Prepared By").font = Font(bold=True)
    ws.cell(row=row, column=4, value="Checked By").font = Font(bold=True)
    ws.cell(row=row, column=7, value="Verified By").font = Font(bold=True)
    ws.cell(row=row + 1, column=1, value=prepared).font = Font(bold=True)
    ws.cell(row=row + 1, column=4, value=checked).font = Font(bold=True)
    ws.cell(row=row + 1, column=7, value=verified).font = Font(bold=True)
    ws.row_dimensions[row + 2].height = 50

    ws.print_area = f"A1:{last}{row+2}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.freeze_panes = "A7"
    return ws


def build_sheet(lines, remarks, date_str, prepared, checked, verified,
                live=True) -> bytes:
    """One adjustment as a standalone workbook."""
    wb = Workbook(); ws = wb.active; ws.title = "ADJUSTMENT"
    write_adjustment(ws, lines, remarks, date_str, prepared, checked,
                     verified, live)
    buf = io.BytesIO(); wb.save(buf); return buf.getvalue()


def build_workbook(chunks, remarks, date_str, prepared, checked, verified,
                   live=True) -> bytes:
    """Every adjustment in one workbook, one worksheet per sheet."""
    wb = Workbook(); wb.remove(wb.active)
    for i, lines in enumerate(chunks, start=1):
        ws = wb.create_sheet(f"ADJ_{i:03d}")
        write_adjustment(ws, lines, remarks, date_str, prepared, checked,
                         verified, live)
    buf = io.BytesIO(); wb.save(buf); return buf.getvalue()


def _n(x):
    """Plain number, no trailing zeros, no thousands separator."""
    return f"{float(x):.7f}".rstrip("0").rstrip(".") or "0"


def make_txt(lines, prefix="SML"):
    """One line per stock movement, no header, no quotes:
        PREFIX,BARCODE,COST,QTY
    Outer side carries the negative qty, single side the positive.

    Returns (bytes, residual_report). The residual is computed from the
    numbers as actually written, not the full-precision ones, because that
    is what iTrade will multiply out."""
    out, report, net = [], [], 0.0
    for ln in lines:
        (obc, odesc, _, oqty, ocost, _), (sbc, sdesc, _, sqty, scost, _) = ln.rows()
        oc, oq = _n(ocost), _n(oqty)
        sc, sq = _n(scost), _n(sqty)
        out.append(f"{prefix},{obc},{oc},{oq}")
        out.append(f"{prefix},{sbc},{sc},{sq}")
        diff = round(float(oc) * float(oq) + float(sc) * float(sq), 2)
        net += diff
        if abs(diff) > 0.004:
            report.append({"Item": sdesc, "Conv": ln.conv,
                           "Written cost": sc, "Off by (AED)": diff})
    return (("\n".join(out) + "\n").encode("ascii", "ignore"),
            {"net": round(net, 2), "rows": report})


def validate(row, master_idx, neg_map, drift_tol=15.0):
    out = []
    dr = row.get("cost_drift_pct")
    if dr is not None and abs(dr) > drift_tol:
        out.append(f"cost drift {dr:+.0f}% — derived {row.get('derived_cost'):.4g} "
                   f"vs own {row.get('own_cost'):.4g}; likely a wrong pair")
    src = master_idx.get(row["par_bc"])
    if src is None:
        return ["source barcode not in masterlist"]
    qty_out = abs(row["outers_needed"])
    if src["stock"] < qty_out:
        out.append(f"source stock {src['stock']:.3f} < {qty_out:.3f} — would go negative")
    neg = neg_map.get(row["neg_bc"])
    if neg is None:
        out.append("target not in the negative report")
    else:
        gap = round(qty_out * row["conv"] - abs(neg), 3)
        if gap > 0.001:
            out.append(f"over-clears by {gap:g}")
        elif gap < -0.001:
            out.append(f"under-clears by {abs(gap):g}")
    if str(src.get("Is Active", "")).strip() == "Unchecked":
        out.append("source item inactive")
    return out




# ==================== verification round-trip ====================
VERIFY_COLS = ["ROW", "KEY", "SECTION", "TYPE", "SINGLE BARCODE",
               "NEGATIVE ITEM", "NEG QTY", "OUTER BARCODE", "OUTER ITEM",
               "OUTER STOCK", "CONV", "OUTERS TO BREAK", "NEW SINGLE QTY",
               "COST DRIFT %", "SYSTEM FLAGS", "VERIFIED (Y/N)",
               "ACTUAL SHELF QTY", "STAFF REMARKS"]


def pair_key(r):
    return f"{r['neg_bc']}|{r['par_bc']}"


def make_verification_book(cand: pd.DataFrame) -> bytes:
    """One sheet per section, numbered serially, with a Y/N column for staff."""
    from openpyxl.worksheet.datavalidation import DataValidation
    wb = Workbook(); wb.remove(wb.active)
    n = 0
    for section, grp in cand.groupby("category", sort=True):
        ws = wb.create_sheet(str(section)[:28] or "OTHER")
        ws.merge_cells(start_row=1, start_column=1, end_row=1,
                       end_column=len(VERIFY_COLS))
        ws["A1"] = f"{COMPANY} — NEGATIVE STOCK VERIFICATION — {section}"
        ws["A1"].font = Font(size=13, bold=True, color="C00000")
        ws["A1"].alignment = CENTER
        ws.merge_cells(start_row=2, start_column=1, end_row=2,
                       end_column=len(VERIFY_COLS))
        ws["A2"] = ("Check the shelf. Put Y only if the pairing is correct and the "
                    "outer is physically there. Put N or leave blank to reject. "
                    "Do not change any other column.")
        ws["A2"].font = Font(italic=True)
        for c, h in enumerate(VERIFY_COLS, start=1):
            cell = ws.cell(row=3, column=c, value=h)
            cell.fill = RED; cell.font = WHITE_BOLD
            cell.alignment = Alignment("center", "center", wrap_text=True)
            cell.border = BOX
        widths = [7, 30, 18, 13, 18, 40, 10, 18, 40, 12, 7, 12, 13, 11, 30, 14, 14, 26]
        for i, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.row_dimensions[3].height = 34

        r = 4
        for rec in grp.to_dict("records"):
            n += 1
            vals = [n, pair_key(rec), rec.get("category", ""), rec.get("kind", ""),
                    str(rec["neg_bc"]), rec["neg_desc"], rec["neg_qty"],
                    str(rec["par_bc"]), rec["par_desc"], rec.get("par_stock", ""),
                    rec.get("conv", 1), rec.get("outers_needed", ""),
                    round(abs(rec.get("outers_needed", 0)) * rec.get("conv", 1), 3),
                    rec.get("cost_drift_pct", ""), rec.get("problems", ""), "", "", ""]
            for c, v in enumerate(vals, start=1):
                cell = ws.cell(row=r, column=c, value=v); cell.border = BOX
                if c in (5, 8):
                    cell.number_format = "@"
            ws.cell(row=r, column=16).fill = PatternFill("solid", fgColor="FFF2CC")
            ws.cell(row=r, column=17).fill = PatternFill("solid", fgColor="FFF2CC")
            ws.cell(row=r, column=18).fill = PatternFill("solid", fgColor="FFF2CC")
            r += 1

        dv = DataValidation(type="list", formula1='"Y,N"', allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"P4:P{r-1}")
        ws.freeze_panes = "A4"
        ws.auto_filter.ref = f"A3:{get_column_letter(len(VERIFY_COLS))}{r-1}"
        ws.column_dimensions["B"].hidden = True      # KEY, needed on re-upload
        ws.print_area = f"A1:{get_column_letter(len(VERIFY_COLS))}{r-1}"
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth = 1
        ws.sheet_properties.pageSetUpPr.fitToPage = True

    buf = io.BytesIO(); wb.save(buf); return buf.getvalue()



# ---- printable check sheet -------------------------------------------
# The full verification workbook has 18 columns and will not print. This is
# the paper version: nine narrow columns, A4 landscape, headings repeated on
# every page, one section per sheet.
PRINT_COLS = [
    ("OUTER BARCODE", 16), ("OUTER DESCRIPTION", 38),
    ("OUTER STOCK", 10), ("OUTER PRICE", 10),
    ("SINGLE BARCODE", 16), ("ITEM NAME", 38),
    ("NEGATIVE STOCK", 11),
    ("BREAK\n(outers)", 10), ("CONV\n(per outer)", 10),
    ("NEW QTY\n(singles)", 11), ("CONV. PRICE\n(per single)", 12),
    ("MOVES\n(AED)", 11), ("CLEARS\n(AED)", 11),
]


def make_print_sheet(cand: pd.DataFrame, date_str="", prepared="") -> bytes:
    """A4 landscape, one sheet per section, with the arithmetic spelled out
    so nobody has to work out what BREAK and CONV mean."""
    wb = Workbook()
    wb.remove(wb.active)
    for section, grp in cand.groupby("category", sort=True):
        ws = wb.create_sheet(str(section)[:28] or "OTHER")
        last = get_column_letter(len(PRINT_COLS))
        for i, (h, w) in enumerate(PRINT_COLS, start=1):
            ws.column_dimensions[get_column_letter(i)].width = w

        ws.merge_cells(f"A1:{last}1")
        ws["A1"] = f"STOCK CHECK — {section}"
        ws["A1"].font = Font(size=13, bold=True)
        ws["A1"].alignment = CENTER

        ws.merge_cells(f"A2:{last}2")
        ws["A2"] = ("Break BREAK outers  ×  CONV each  =  NEW QTY singles, "
                    "clearing the NEGATIVE STOCK. Single cost becomes CONV. "
                    "PRICE.    MOVES = value the adjustment shifts;  CLEARS = "
                    "negative value it removes. They differ when the single's "
                    "own cost is higher than the outer's.")
        ws["A2"].font = Font(size=9, italic=True)
        ws["A2"].alignment = Alignment("center")

        ws.merge_cells(f"A3:{last}3")
        ws["A3"] = (f"Date: {date_str}      Prepared by: {prepared}"
                    f"      Checked by: ____________________")
        ws["A3"].font = Font(size=9)

        for c, (h, _) in enumerate(PRINT_COLS, start=1):
            cell = ws.cell(row=4, column=c, value=h)
            cell.fill = GREY
            cell.font = Font(bold=True, size=9)
            cell.alignment = Alignment("center", "center", wrap_text=True)
            cell.border = BOX
        ws.row_dimensions[4].height = 30

        r = 5
        for rec in grp.sort_values("neg_val").to_dict("records"):
            conv = rec.get("conv", 1) or 1
            cost = rec.get("par_cost", 0) or 0
            outers = rec.get("outers_needed", 0) or 0
            vals = [str(rec.get("par_bc", "")), rec.get("par_desc", ""),
                    rec.get("par_stock", ""), cost,
                    str(rec.get("neg_bc", "")), rec.get("neg_desc", ""),
                    rec.get("neg_qty", 0),
                    outers, conv, round(abs(outers) * conv, 3),
                    round(cost / conv, 7) if conv else 0,
                    round(abs(outers) * cost, 2),
                    round(abs(rec.get("neg_val", 0) or 0), 2)]
            for c, v in enumerate(vals, start=1):
                cell = ws.cell(row=r, column=c, value=v)
                cell.border = BOX
                cell.font = Font(size=9)
                if c in (1, 5):
                    cell.number_format = "@"
                    cell.alignment = Alignment("center")
                elif c in (3, 7, 8, 9, 10):
                    cell.alignment = Alignment("center")
                elif c in (4, 11):
                    cell.number_format = "0.00####"
                    cell.alignment = Alignment("right")
                elif c in (12, 13):
                    cell.number_format = "#,##0.00"
                    cell.alignment = Alignment("right")
                if c in (8, 9, 10):
                    cell.fill = PatternFill("solid", fgColor="EFEFEF")
            ws.row_dimensions[r].height = 16
            r += 1

        val = float(grp["neg_val"].abs().sum())
        moves = float(sum((g.get("outers_needed", 0) or 0)
                          * (g.get("par_cost", 0) or 0)
                          for g in grp.to_dict("records")))
        ws.cell(row=r, column=11, value="SHEET TOTAL").font = Font(
            bold=True, size=10)
        ws.cell(row=r, column=11).alignment = Alignment("right")
        for col, amount in ((12, moves), (13, val)):
            t = ws.cell(row=r, column=col, value=round(amount, 2))
            t.font = Font(bold=True, size=10)
            t.fill = GREY
            t.number_format = "#,##0.00"
            t.alignment = Alignment("right")
        ws.cell(row=r, column=1,
                value=f"{len(grp)} lines").font = Font(size=9, bold=True)
        for c in range(1, len(PRINT_COLS) + 1):
            ws.cell(row=r, column=c).border = BOX

        ws.cell(row=r + 2, column=1,
                value="Signature: ______________________").font = Font(size=9)

        ws.freeze_panes = "A5"
        ws.print_area = f"A1:{last}{r + 2}"
        ws.print_title_rows = "1:4"
        ws.page_setup.orientation = "landscape"
        ws.page_setup.paperSize = ws.PAPERSIZE_A4
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_margins.left = ws.page_margins.right = 0.25
        ws.page_margins.top = ws.page_margins.bottom = 0.35

    return _wb_bytes(wb)


def _wb_bytes(wb):
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def parse_serials(text, biggest):
    """'1,3,5-9 12' -> {1,3,5,6,7,8,9,12}. Ignores anything out of range."""
    out = set()
    for chunk in re.split(r"[,\s]+", str(text or "").strip()):
        if not chunk:
            continue
        m = re.fullmatch(r"(\d+)\s*[-–]\s*(\d+)", chunk)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            out.update(range(min(a, b), max(a, b) + 1))
        elif chunk.isdigit():
            out.add(int(chunk))
    return {n for n in out if 1 <= n <= biggest}


def read_verification(raw: bytes) -> pd.DataFrame:
    """Read back every sheet, keep the rows marked Y."""
    book = pd.read_excel(io.BytesIO(raw), sheet_name=None, header=2, dtype=str)
    out = []
    for name, t in book.items():
        if "KEY" not in t.columns or "VERIFIED (Y/N)" not in t.columns:
            continue
        t = t[t["KEY"].notna()]
        t["_verified"] = (t["VERIFIED (Y/N)"].astype(str).str.strip().str.upper()
                          .isin(["Y", "YES", "OK", "1", "TRUE"]))
        t["_sheet"] = name
        out.append(t[["ROW", "KEY", "_verified", "_sheet",
                      "ACTUAL SHELF QTY", "STAFF REMARKS"]])
    if not out:
        raise ValueError("No verification sheets found — is this the exported file?")
    v = pd.concat(out, ignore_index=True)
    v["ROW"] = pd.to_numeric(v["ROW"], errors="coerce")
    return v.sort_values("ROW")


