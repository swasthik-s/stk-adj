"""Catalogue import and product-image lookup.

The importer keeps every cell as text, so barcode leading zeros survive a
round trip through Excel. Images come from Open Food Facts, a free source that
needs no key; every candidate keeps its source and confidence.
"""
from __future__ import annotations

import io
import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pandas as pd

OPEN_FOOD_FACTS = "https://world.openfoodfacts.org"
USER_AGENT = "STK-ADJ/2.0 (inventory operations workspace)"
MAX_ROWS = 100_000


def _unique_headers(values) -> list[str]:
    headers, seen = [], {}
    for index, value in enumerate(values):
        name = str(value).strip() or f"Column {index + 1}"
        seen[name] = seen.get(name, 0) + 1
        headers.append(name if seen[name] == 1 else f"{name}_{seen[name]}")
    return headers


def _read_csv(raw: bytes) -> pd.DataFrame:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return pd.read_csv(
                io.BytesIO(raw), header=None, dtype=str, sep=None, engine="python",
                keep_default_na=False, encoding=encoding,
            )
        except UnicodeDecodeError:
            continue
    raise ValueError("The CSV encoding could not be read. Save it as UTF-8 and try again.")


def read_table(raw: bytes, filename: str = "master.csv") -> dict:
    suffix = Path(filename).suffix.lower()
    if suffix in {".xlsx", ".xlsm", ".xls"}:
        frame = pd.read_excel(io.BytesIO(raw), header=None, dtype=str, sheet_name=0)
        sheet = "Sheet1"
    else:
        frame = _read_csv(raw)
        sheet = ""

    frame = frame.fillna("")
    rows = frame.values.tolist()

    header_index = 0
    for index, row in enumerate(rows[:20]):
        filled = [str(cell).strip() for cell in row if str(cell).strip()]
        if len(filled) >= 2:
            header_index = index
            break

    headers = _unique_headers(rows[header_index] if rows else [])
    data = []
    for row in rows[header_index + 1:]:
        if not any(str(cell).strip() for cell in row):
            continue
        data.append({headers[i]: str(row[i]) if i < len(row) else "" for i in range(len(headers))})

    return {
        "headers": headers,
        "rows": data[:MAX_ROWS],
        "rowCount": len(data),
        "truncated": len(data) > MAX_ROWS,
        "sheet": sheet,
        "headerRow": header_index + 1,
    }


def xlsx_bytes(frame: pd.DataFrame) -> bytes:
    buffer = io.BytesIO()
    with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
        frame.to_excel(writer, index=False, sheet_name="Catalogue")
        sheet = writer.sheets["Catalogue"]
        for column in sheet.columns:
            letter = column[0].column_letter
            width = max((len(str(cell.value or "")) for cell in column[:200]), default=10)
            sheet.column_dimensions[letter].width = min(max(width + 2, 12), 52)
    return buffer.getvalue()


def _get_json(url: str) -> dict:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=12) as response:
        return json.loads(response.read().decode("utf-8", "replace"))


def _words(text: str) -> set[str]:
    return {word for word in "".join(ch.lower() if ch.isalnum() else " " for ch in text).split() if len(word) > 2}


def _candidate(product: dict, confidence: float, reasons: list[str]) -> dict | None:
    image = product.get("image_front_url") or product.get("image_url")
    if not image:
        return None
    return {
        "imageUrl": image,
        "productName": (product.get("product_name") or "").strip(),
        "brand": (product.get("brands") or "").strip(),
        "quantity": (product.get("quantity") or "").strip(),
        "barcode": (product.get("code") or "").strip(),
        "source": "Open Food Facts",
        "confidence": round(confidence, 2),
        "reasons": reasons,
    }


def find_product_images(barcode: str = "", name: str = "") -> dict:
    """Looks up product images by barcode, then by name, and ranks the results."""
    candidates: list[dict] = []
    notes: list[str] = []
    query = name.strip()

    if barcode:
        fields = "code,product_name,brands,quantity,image_front_url,image_url"
        url = f"{OPEN_FOOD_FACTS}/api/v2/product/{urllib.parse.quote(barcode)}.json?fields={fields}"
        try:
            payload = _get_json(url)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                payload = {}
            else:
                raise RuntimeError(f"Image service returned HTTP {exc.code}.") from exc
        product = payload.get("product") if payload.get("status") == 1 else None
        if product:
            found = _candidate(product, 0.95, ["Barcode match"])
            if found:
                found["reasons"].append("Open Food Facts record")
                candidates.append(found)
            else:
                notes.append("The barcode was found, but the record has no image.")

    if query:
        params = urllib.parse.urlencode({
            "search_terms": query,
            "search_simple": 1,
            "action": "process",
            "json": 1,
            "page_size": 8,
            "fields": "code,product_name,brands,quantity,image_front_url,image_url",
        })
        try:
            payload = _get_json(f"{OPEN_FOOD_FACTS}/cgi/search.pl?{params}")
        except urllib.error.HTTPError as exc:
            if candidates:
                notes.append(f"Name search failed with HTTP {exc.code}; barcode result kept.")
                payload = {}
            else:
                raise RuntimeError(f"Image service returned HTTP {exc.code}.") from exc
        wanted = _words(query)
        for product in payload.get("products", []):
            title = (product.get("product_name") or "") + " " + (product.get("brands") or "")
            overlap = len(wanted & _words(title)) / max(1, len(wanted)) if wanted else 0
            confidence = 0.4 + overlap * 0.4
            reasons = [f"{int(round(overlap * 100))}% word match"]
            found = _candidate(product, confidence, reasons)
            if found:
                candidates.append(found)

    seen: set[str] = set()
    unique = []
    for candidate in sorted(candidates, key=lambda entry: entry["confidence"], reverse=True):
        if candidate["imageUrl"] in seen:
            continue
        seen.add(candidate["imageUrl"])
        unique.append(candidate)

    if not unique and not notes:
        notes.append("No image was found in Open Food Facts. Add the image link by hand, or try a different barcode.")
    return {"barcode": barcode, "query": query, "candidates": unique[:8], "notes": " ".join(notes)}
