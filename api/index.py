from __future__ import annotations

import hmac
import io
import os
import sys
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from core import item_templates, matching_engine, xlsx_template
from core.mongo_store import MongoStore

app = FastAPI(title="STK-ADJ API", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
)
MAX_UPLOAD_BYTES = 4 * 1024 * 1024


def get_store() -> MongoStore | None:
    uri = os.getenv("MONGODB_URI", "").strip()
    if not uri:
        return None
    try:
        store = MongoStore(uri, os.getenv("MONGODB_DATABASE", "stockadj"), timeout_ms=3500)
        store.ensure_indexes()
        return store
    except Exception:
        return None


async def read_upload(file: UploadFile, allowed: set[str]) -> bytes:
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in allowed:
        raise HTTPException(415, f"Unsupported file type: {suffix or 'unknown'}")
    raw = await file.read()
    if not raw:
        raise HTTPException(400, "The uploaded file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "This endpoint currently accepts files up to 4 MB. Direct object-storage uploads are required for larger files.")
    return raw


def workbook_response(data: bytes, filename: str) -> Response:
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/health")
def health() -> dict[str, Any]:
    store = get_store()
    database = "not_configured"
    if store is not None:
        ok, _detail = store.check()
        database = "connected" if ok else "unavailable"
    return {"ok": True, "service": "stk-adj-api", "version": "2.0.0", "database": database}


@app.post("/api/auth/verify")
def verify_pin(payload: dict[str, str]) -> dict[str, bool]:
    supplied = payload.get("pin", "")
    configured = os.getenv("APP_PIN", "")
    store = get_store()
    if store is not None:
        try:
            configured = store.get_settings().get("pin") or configured
        except Exception:
            pass
    if not configured:
        raise HTTPException(503, "Set APP_PIN in Vercel environment variables or configure the PIN in MongoDB settings.")
    if not supplied or not hmac.compare_digest(str(supplied), str(configured)):
        raise HTTPException(401, "Incorrect PIN.")
    return {"authenticated": True}


@app.post("/api/converters/pdf")
async def pdf_to_excel(file: UploadFile = File(...)) -> Response:
    raw = await read_upload(file, {".pdf"})
    try:
        import pdfplumber
        tables: list[pd.DataFrame] = []
        extracted_text: list[list[Any]] = []
        with pdfplumber.open(io.BytesIO(raw)) as pdf:
            for page_number, page in enumerate(pdf.pages, 1):
                for table in page.extract_tables() or []:
                    rows = [[str(cell or "").strip() for cell in row] for row in table]
                    rows = [row for row in rows if any(row)]
                    if rows:
                        tables.append(pd.DataFrame(rows[1:], columns=rows[0]) if len(rows) > 1 else pd.DataFrame(rows))
                for line in (page.extract_text() or "").splitlines():
                    if line.strip():
                        extracted_text.append([page_number, line.strip()])
        output = io.BytesIO()
        with pd.ExcelWriter(output, engine="openpyxl") as writer:
            for index, frame in enumerate(tables[:20], 1):
                frame.to_excel(writer, index=False, sheet_name=f"Table {index}")
            if extracted_text:
                pd.DataFrame(extracted_text, columns=["Page", "Extracted text"]).to_excel(writer, index=False, sheet_name="Text")
            if not tables and not extracted_text:
                pd.DataFrame([{"Status": "No selectable text or tables found. Scanned-PDF OCR parity is pending."}]).to_excel(writer, index=False, sheet_name="Result")
        filename = (Path(file.filename or "document").stem[:80] or "document") + ".xlsx"
        return workbook_response(output.getvalue(), filename)
    except Exception as exc:
        raise HTTPException(422, f"PDF extraction failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/converters/image")
async def image_to_excel(file: UploadFile = File(...)) -> Response:
    raw = await read_upload(file, {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"})
    try:
        import numpy as np
        from PIL import Image
        from rapidocr import RapidOCR

        image = np.array(Image.open(io.BytesIO(raw)).convert("RGB"))
        result = RapidOCR()(image)
        boxes = getattr(result, "boxes", None) or []
        texts = getattr(result, "txts", None) or []
        tokens = []
        for box, text in zip(boxes, texts):
            xs = [float(point[0]) for point in box]
            ys = [float(point[1]) for point in box]
            tokens.append((sum(ys) / len(ys), min(xs), max(xs), str(text)))
        tokens.sort(key=lambda item: (item[0], item[1]))
        groups: list[list[tuple[float, float, float, str]]] = []
        for token in tokens:
            row = next((candidate for candidate in reversed(groups)
                        if abs(sum(item[0] for item in candidate) / len(candidate) - token[0]) <= 14), None)
            if row is None:
                groups.append([token])
            else:
                row.append(token)
        rows = []
        for row in groups:
            row.sort(key=lambda item: item[1])
            rows.append([item[3] for item in row])
        output = io.BytesIO()
        with pd.ExcelWriter(output, engine="openpyxl") as writer:
            width = max((len(row) for row in rows), default=1)
            pd.DataFrame([row + [""] * (width - len(row)) for row in rows]).to_excel(writer, index=False, header=False, sheet_name="Extracted")
            pd.DataFrame([[item[3]] for item in tokens], columns=["OCR text"]).to_excel(writer, index=False, sheet_name="Raw OCR")
        filename = (Path(file.filename or "image").stem[:80] or "image") + ".xlsx"
        return workbook_response(output.getvalue(), filename)
    except Exception as exc:
        raise HTTPException(422, f"Image OCR failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/audit/master")
async def audit_master(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await read_upload(file, {".csv"})
    frame = None
    errors = []
    for encoding in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            frame = pd.read_csv(io.BytesIO(raw), dtype=str, encoding=encoding, sep=",", engine="c", on_bad_lines="warn")
            if len(frame.columns) == 1:
                frame = pd.read_csv(io.BytesIO(raw), dtype=str, encoding=encoding, sep=None, engine="python", on_bad_lines="warn")
            break
        except Exception as exc:
            errors.append(f"{encoding}: {exc}")
    if frame is None:
        raise HTTPException(422, "Unable to parse CSV: " + " | ".join(errors))
    aliases = {
        "Item": ["item name", "item description", "description", "product name", "name", "item"],
        "Barcode": ["item barcode", "barcode", "bar code", "ean", "item code", "item no", "sku"],
        "Stock": ["stock", "current stock", "stock qty", "stock quantity", "qty", "quantity", "closing stock", "balance"],
        "Cost": ["cost", "cost price", "last cost", "wac", "weighted average cost", "purchase price", "unit cost"],
        "Selling price": ["net mrp", "lp price", "selling price", "sell price", "retail price", "mrp", "sale price"],
        "Category": ["class", "category", "department", "group", "item category"],
        "Pack / unit": ["pack qty", "packing", "pack", "unit", "uom"],
    }
    normalize = lambda value: " ".join("".join(ch.lower() if ch.isalnum() else " " for ch in str(value)).split())
    normalized = {normalize(column): column for column in frame.columns}
    mapping = {key: next((normalized[normalize(alias)] for alias in choices if normalize(alias) in normalized), None) for key, choices in aliases.items()}

    def numeric(column: str | None) -> pd.Series:
        if not column:
            return pd.Series([float("nan")] * len(frame), index=frame.index)
        values = frame[column].fillna("").astype(str).str.strip().str.replace(",", "", regex=False)
        values = values.str.replace(r"^\((.*)\)$", r"-\1", regex=True).str.replace(r"[^0-9.\-]", "", regex=True)
        return pd.to_numeric(values, errors="coerce")

    stock, cost, selling = numeric(mapping["Stock"]), numeric(mapping["Cost"]), numeric(mapping["Selling price"])
    barcodes = frame[mapping["Barcode"]].fillna("").astype(str).str.strip() if mapping["Barcode"] else pd.Series([""] * len(frame))
    duplicate_codes = set(barcodes[barcodes.ne("") & barcodes.duplicated(keep=False)].tolist())
    rows = []
    for position, (_, row) in enumerate(frame.iterrows()):
        flags = []
        stock_value, cost_value, selling_value, barcode = stock.iloc[position], cost.iloc[position], selling.iloc[position], barcodes.iloc[position]
        if pd.notna(stock_value) and stock_value < 0:
            flags.append("Negative stock")
        if pd.notna(cost_value) and pd.notna(selling_value) and cost_value > selling_value:
            flags.append("Selling below cost")
        if mapping["Item"] and not str(row.get(mapping["Item"], "")).strip():
            flags.append("Missing item name")
        if not mapping["Item"]:
            flags.append("Item column not mapped")
        if not barcode:
            flags.append("Missing barcode")
        if barcode in duplicate_codes:
            flags.append("Duplicate barcode")
        rows.append({
            "row": position + 2, "barcode": barcode,
            "item": str(row.get(mapping["Item"], "")) if mapping["Item"] else "",
            "stock": None if pd.isna(stock_value) else float(stock_value),
            "cost": None if pd.isna(cost_value) else float(cost_value),
            "selling_price": None if pd.isna(selling_value) else float(selling_value),
            "issues": flags,
        })
    counts = {
        "rows": len(frame),
        "negative_stock": sum("Negative stock" in row["issues"] for row in rows),
        "below_cost": sum("Selling below cost" in row["issues"] for row in rows),
        "missing_barcode": sum("Missing barcode" in row["issues"] for row in rows),
        "missing_name": sum("Missing item name" in row["issues"] for row in rows),
        "duplicate_barcode": sum("Duplicate barcode" in row["issues"] for row in rows),
    }
    return {"mapping": mapping, "counts": counts, "rows": rows}


@app.post("/api/matching/breaks")
def match_breaks(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        master = pd.DataFrame(payload.get("master", []))
        negatives = pd.DataFrame(payload.get("negatives", []))
        candidates, combos = matching_engine.find_breaks(master, negatives, float(payload.get("threshold", 0.8)), bool(payload.get("skip_combo", True)))
        return {
            "candidates": candidates.where(pd.notna(candidates), None).to_dict("records"),
            "combos": combos.where(pd.notna(combos), None).to_dict("records"),
        }
    except Exception as exc:
        raise HTTPException(422, f"Matching failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/matching/swaps")
def match_swaps(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        candidates = matching_engine.find_swaps(
            pd.DataFrame(payload.get("master", [])),
            pd.DataFrame(payload.get("negatives", [])),
            float(payload.get("low", 0.85)),
            float(payload.get("high", 0.97)),
            float(payload.get("price_tolerance", 0.25)),
        )
        return {"candidates": candidates.where(pd.notna(candidates), None).to_dict("records")}
    except Exception as exc:
        raise HTTPException(422, f"Swap analysis failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/item-templates/pdf")
def item_template_pdf(payload: dict[str, Any]) -> Response:
    try:
        data = item_templates.build_pdf(payload["kind"], payload.get("header", {}), payload.get("rows", []), ref=payload.get("ref", ""))
        return Response(data, media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="item-request.pdf"'})
    except Exception as exc:
        raise HTTPException(422, f"Item template generation failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/layouts/scan")
async def scan_layout(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await read_upload(file, {".xlsx", ".xlsm"})
    try:
        return {"sheets": xlsx_template.sheet_names(raw), "layout": xlsx_template.scan(raw)}
    except Exception as exc:
        raise HTTPException(422, f"Template scan failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/layouts/fill")
def fill_layout(payload: dict[str, Any]) -> Response:
    try:
        import base64
        template = base64.b64decode(payload["template_base64"], validate=True)
        output = xlsx_template.fill(template, payload["layout"], payload.get("header", {}), payload.get("rows", []), gp_values=payload.get("gp_values"), blanks=payload.get("blanks"), page_fit=bool(payload.get("page_fit", True)))
        return workbook_response(output, payload.get("filename", "completed-template.xlsx"))
    except Exception as exc:
        raise HTTPException(422, f"Template fill failed: {type(exc).__name__}: {exc}") from exc


@app.get("/api/settings")
def read_settings() -> dict[str, Any]:
    store = get_store()
    if store is None:
        raise HTTPException(503, "MongoDB is not configured or unavailable.")
    return store.get_settings()


@app.put("/api/settings")
def write_settings(payload: dict[str, Any]) -> dict[str, bool]:
    store = get_store()
    if store is None:
        raise HTTPException(503, "MongoDB is not configured or unavailable.")
    clean = {key: value for key, value in payload.items() if key in store.DEFAULTS and key != "pin"}
    if not store.save_settings(clean):
        raise HTTPException(500, "Settings could not be saved.")
    return {"saved": True}
