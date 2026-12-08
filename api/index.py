from __future__ import annotations

import hmac
import io
import json
import zipfile
import os
import re
import sys
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from core import image_pipeline, item_templates, matching_engine, negative_stock, pdf_pipeline, xlsx_template
from core.mongo_store import MongoStore

app = FastAPI(title="STK-ADJ API", version="2.0.0")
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



async def read_private_blob(payload: dict[str, Any], allowed: set[str], max_bytes: int = 50 * 1024 * 1024) -> tuple[bytes, str]:
    pathname = str(payload.get("pathname", ""))
    if not pathname.startswith("stk-adj/uploads/") or ".." in pathname.split("/"):
        raise HTTPException(400, "Invalid private upload reference.")
    suffix = Path(pathname).suffix.lower()
    if suffix not in allowed:
        raise HTTPException(415, f"Unsupported file type: {suffix or 'unknown'}")
    try:
        from vercel import blob
        metadata = await blob.head_blob(pathname)
        if metadata.size > max_bytes:
            raise HTTPException(413, "File exceeds the processing size limit.")
        result = await blob.get_blob(pathname, access="private")
        return result.body, Path(pathname).name
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Could not read private Blob upload: {type(exc).__name__}: {exc}") from exc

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
def verify_pin(payload: dict[str, str], request: Request) -> dict[str, bool]:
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
    tries = int(request.session.get("pin_tries", 0))
    if tries >= 5:
        raise HTTPException(429, "Too many PIN attempts. Start a new browser session.")
    if not supplied or not hmac.compare_digest(str(supplied), str(configured)):
        request.session["pin_tries"] = tries + 1
        raise HTTPException(401, "Incorrect PIN.")
    request.session["pin_tries"] = 0
    request.session["authed"] = True
    return {"authenticated": True}


@app.post("/api/converters/pdf")
async def pdf_to_excel(
    file: UploadFile = File(...),
    only_data: bool = Form(True),
    merge_same: bool = Form(True),
    prefix: str = Form("SML"),
    dpi: int = Form(300),
) -> Response:
    raw = await read_upload(file, {".pdf"})
    try:
        files, summary = pdf_pipeline.process_pdf(
            raw, file.filename or "document", only_data, merge_same,
            prefix.strip() or "SML", max(120, min(400, dpi)),
        )
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for name, data in files.items():
                bundle.writestr(name, data)
            bundle.writestr("STK-ADJ-PDF-Summary.json", json.dumps(summary, ensure_ascii=False, indent=2))
        return Response(
            archive.getvalue(), media_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="STK-ADJ-PDF-Exports.zip"',
                     "X-STK-ADJ-Pages": str(summary["pages"]),
                     "X-STK-ADJ-Invoice-Lines": str(summary["invoice_lines"]),
                     "X-STK-ADJ-OCR-Pages": str(len(summary["ocr_pages"])),
                     "X-STK-ADJ-Import-Withheld": str(summary["ocr_import_withheld"]).lower()},
        )
    except Exception as exc:
        raise HTTPException(422, f"PDF processing failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/converters/image/analyze")
async def analyze_image(file: UploadFile = File(...), mode: str = Form("Only Table")) -> dict[str, Any]:
    raw = await read_upload(file, {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif"})
    try:
        frame, raw_text, dimensions = image_pipeline.analyze_image(raw, mode)
        rows = json.loads(frame.to_json(orient="records"))
        return {"columns": list(frame.columns), "rows": rows, "raw_text": raw_text,
                "width": dimensions[0], "height": dimensions[1],
                "source_name": Path(file.filename or "image").stem}
    except Exception as exc:
        raise HTTPException(422, f"Image OCR failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/converters/image/export")
def export_image(payload: dict[str, Any]) -> Response:
    try:
        frame = pd.DataFrame(payload.get("rows", []), columns=payload.get("columns") or None)
        output = io.BytesIO()
        stem = re.sub(r"[^A-Za-z0-9_-]+", "_", str(payload.get("filename", "image")))[:48] or "image"
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as bundle:
            bundle.writestr(stem + ".xlsx", image_pipeline.xlsx_bytes(frame))
            bundle.writestr(stem + ".csv", frame.to_csv(index=False).encode("utf-8-sig"))
            bundle.writestr(stem + ".txt", frame.to_csv(index=False, sep="\\t").encode("utf-8"))
            bundle.writestr(stem + "_raw.txt", str(payload.get("raw_text", "")).encode("utf-8"))
        return Response(output.getvalue(), media_type="application/zip",
                        headers={"Content-Disposition": 'attachment; filename="STK-ADJ-Image-Exports.zip"'})
    except Exception as exc:
        raise HTTPException(422, f"Image export failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/converters/image")
async def image_to_excel(file: UploadFile = File(...), mode: str = Form("Only Table")) -> Response:
    raw = await read_upload(file, {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif"})
    try:
        frame, _raw_text, _dimensions = image_pipeline.analyze_image(raw, mode)
        filename = (Path(file.filename or "image").stem[:80] or "image") + ".xlsx"
        return workbook_response(image_pipeline.xlsx_bytes(frame), filename)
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


@app.post("/api/negative-stock/analyze")
async def analyze_negative_stock(
    master_file: UploadFile = File(...),
    negative_file: UploadFile = File(...),
    threshold: float = Form(0.8),
    include_swaps: bool = Form(False),
) -> dict[str, Any]:
    master_raw = await read_upload(master_file, {".csv"})
    negative_raw = await read_upload(negative_file, {".xlsx", ".xls"})
    try:
        master = negative_stock.load_master(master_raw)
        negatives = negative_stock.load_negatives(negative_raw)
        candidates, combos = negative_stock.find_breaks(master, negatives, threshold, True)
        master_index = master.set_index("Item Barcode").to_dict("index")
        negative_map = dict(zip(negatives["bc"].astype(str), negatives["qty"]))
        if len(candidates):
            candidates["problems"] = candidates.apply(
                lambda row: "; ".join(negative_stock.validate(row, master_index, negative_map)),
                axis=1,
            )
            candidates["use"] = True
        else:
            candidates["problems"] = pd.Series(dtype=str)
            candidates["use"] = pd.Series(dtype=bool)
        swaps = negative_stock.find_swaps(master, negatives, 0.85, 0.97, 0.25) if include_swaps else pd.DataFrame()
        session_id = None
        run_id = None
        store = get_store()
        settings = store.get_settings() if store else {}
        if store:
            try:
                ok, sid = store.save_session(
                    neg_df=negatives,
                    source={"master_file": master_file.filename or "", "negative_file": negative_file.filename or ""},
                    settings={"threshold": threshold},
                    cand_df=candidates,
                    note="web analysis",
                )
                if ok:
                    session_id = sid
                ok_run, rid = store.save_run(
                    categories=sorted(negatives["category"].dropna().astype(str).unique().tolist()),
                    mode="bundle-break",
                    settings={"threshold": threshold},
                    candidates_df=candidates,
                    combos_df=combos,
                    note="STK-ADJ Web",
                )
                if ok_run:
                    run_id = rid
            except Exception:
                pass
        def records(frame: pd.DataFrame) -> list[dict[str, Any]]:
            if frame is None or frame.empty:
                return []
            return __import__("json").loads(frame.to_json(orient="records"))
        return {
            "summary": {
                "master_items": int(len(master)),
                "negative_lines": int(len(negatives)),
                "negative_value": round(float(negatives["val"].sum()), 2),
                "candidate_count": int(len(candidates)),
                "combo_review_count": int(len(combos)),
                "swap_count": int(len(swaps)),
            },
            "candidates": records(candidates),
            "combos": records(combos),
            "swaps": records(swaps),
            "session_id": session_id,
            "run_id": run_id,
        }
    except Exception as exc:
        raise HTTPException(422, f"Negative-stock analysis failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/negative-stock/verification")
def negative_stock_verification(payload: dict[str, Any]) -> Response:
    try:
        candidates = pd.DataFrame(payload.get("candidates", []))
        if candidates.empty:
            raise HTTPException(400, "No candidates were supplied.")
        data = negative_stock.make_verification_book(candidates)
        return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": 'attachment; filename="STK-ADJ-Verification.xlsx"'})
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Verification workbook failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/negative-stock/verification/import")
async def import_verification(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await read_upload(file, {".xlsx"})
    try:
        result = negative_stock.read_verification(raw)
        return {"rows": __import__("json").loads(result.to_json(orient="records")),
                "verified_count": int(result["_verified"].sum())}
    except Exception as exc:
        raise HTTPException(422, f"Verification import failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/negative-stock/build")
def build_negative_adjustments(payload: dict[str, Any]) -> Response:
    try:
        selected = [row for row in payload.get("candidates", []) if row.get("use", True)]
        if not selected:
            raise HTTPException(400, "Select at least one candidate.")
        per_sheet = max(1, min(60, int(payload.get("pairs_per_sheet", 11))))
        prefix = str(payload.get("prefix", "SML")).strip() or "SML"
        date_text = str(payload.get("date", ""))
        prepared = str(payload.get("prepared", ""))
        checked = str(payload.get("checked", ""))
        verified = str(payload.get("verified", ""))
        remarks = str(payload.get("remarks", "OUTER BREAK FOR NEGATIVE STOCK"))
        live = bool(payload.get("live", True))
        lines = [
            negative_stock.Line(
                str(row["par_bc"]), str(row["par_desc"]),
                "OFR" if float(row.get("conv", 1)) != 1 else "PCS",
                float(row["outers_needed"]), float(row["par_cost"]),
                str(row["neg_bc"]), str(row["neg_desc"]), "PCS",
                float(row.get("conv", 1)),
            )
            for row in selected
        ]
        chunks = [lines[index:index + per_sheet] for index in range(0, len(lines), per_sheet)]
        workbook = negative_stock.build_workbook(chunks, remarks, date_text, prepared, checked, verified, live=live)
        combined_txt, residual = negative_stock.make_txt(lines, prefix)
        work_rows = []
        for sheet_no, chunk in enumerate(chunks, 1):
            for line in chunk:
                outer, single = line.rows()
                work_rows.append({
                    "FILE": f"ADJ_{sheet_no:03d}", "OUTER BARCODE": outer[0],
                    "SINGLE BARCODE": single[0], "OUTER ITEM": outer[1],
                    "SINGLE ITEM": single[1], "CONV": line.conv,
                    "OUTER QTY": outer[3], "SINGLE QTY": single[3],
                    "COST OUTER": outer[4], "COST SINGLE": single[4],
                    "OUTER VALUE": outer[5], "SINGLE VALUE": single[5],
                    "DIFFERENCE": round(outer[5] + single[5], 2),
                })
        working = io.BytesIO()
        work_df = pd.DataFrame(work_rows)
        for column in ("OUTER BARCODE", "SINGLE BARCODE"):
            work_df[column] = work_df[column].astype(str)
        with pd.ExcelWriter(working, engine="openpyxl") as writer:
            work_df.to_excel(writer, sheet_name="WORKING", index=False)
        import zipfile
        archive = io.BytesIO()
        stamp = date_text.replace("-", "") or "DRAFT"
        files_to_save = {
            f"ADJUSTMENTS_{stamp}.xlsx": workbook,
            f"ADJUSTMENTS_{stamp}.txt": combined_txt,
            f"WORKING_{stamp}.xlsx": working.getvalue(),
        }
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for name, data in files_to_save.items():
                bundle.writestr(name, data)
            for index, chunk in enumerate(chunks, 1):
                txt, _ = negative_stock.make_txt(chunk, prefix)
                bundle.writestr(f"ADJ_{index:03d}.txt", txt)
        store = get_store()
        saved_batch = None
        if store:
            ok, result = store.save_batch(
                label=f"{date_text} · {len(lines)} pairs · {len(chunks)} sheets",
                files=files_to_save,
                meta={"remarks": remarks, "pairs": len(lines), "sheets": len(chunks), "per_sheet": per_sheet, "residual": residual},
                run_id=payload.get("run_id"),
            )
            if ok:
                saved_batch = result
        return Response(
            archive.getvalue(), media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="STK-ADJ-{stamp}.zip"',
                     "X-STK-ADJ-Pairs": str(len(lines)),
                     "X-STK-ADJ-Sheets": str(len(chunks)),
                     "X-STK-ADJ-Net": str(residual["net"]),
                     "X-STK-ADJ-Saved-Batch": saved_batch or ""},
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Adjustment workbook generation failed: {type(exc).__name__}: {exc}") from exc

@app.get("/api/auth/session")
def auth_session(request: Request) -> dict[str, bool]:
    return {"authenticated": bool(request.session.get("authed"))}

@app.post("/api/auth/logout")
def auth_logout(request: Request) -> dict[str, bool]:
    request.session.clear()
    return {"authenticated": False}

@app.middleware("http")
async def require_workspace_auth(request: Request, call_next):
    public_paths = {"/api/health", "/api/auth/verify", "/api/auth/session"}
    if request.url.path.startswith("/api/") and request.url.path not in public_paths:
        if not request.session.get("authed"):
            return JSONResponse({"detail": "Authentication required."}, status_code=401)
    return await call_next(request)

from starlette.middleware.sessions import SessionMiddleware
_session_secret = os.getenv("SESSION_SECRET") or os.getenv("APP_PIN") or "local-development-only-change-me"
app.add_middleware(SessionMiddleware, secret_key=_session_secret, same_site="lax", https_only=bool(os.getenv("VERCEL")))

def _mongo_json(value: Any) -> Any:
    from datetime import datetime
    from bson import ObjectId
    if isinstance(value, ObjectId): return str(value)
    if isinstance(value, datetime): return value.isoformat()
    if isinstance(value, dict):
        result = {k: _mongo_json(v) for k, v in value.items() if k != "_id"}
        if "_id" in value: result["id"] = str(value["_id"])
        return result
    if isinstance(value, list): return [_mongo_json(v) for v in value]
    if isinstance(value, bytes): return None
    return value

@app.get('/api/archive/sessions')
def archive_sessions() -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    return {'items': [_mongo_json(item) for item in store.list_sessions()]}

@app.get('/api/archive/sessions/{session_id}')
def archive_session(session_id: str) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    item = store.get_session(session_id)
    if item is None: raise HTTPException(404, 'Session not found.')
    return _mongo_json(item)

@app.delete('/api/archive/sessions/{session_id}')
def delete_archive_session(session_id: str) -> dict[str, bool]:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    if not store.delete_session(session_id): raise HTTPException(404, 'Session could not be deleted.')
    return {'deleted': True}

@app.get('/api/archive/snapshots')
def archive_snapshots() -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    return {'items': [_mongo_json(item) for item in store.list_snapshots()]}

@app.get('/api/archive/runs')
def archive_runs() -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    return {'items': [_mongo_json(item) for item in store.list_runs()]}

@app.get('/api/archive/batches')
def archive_batches() -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    return {'items': [_mongo_json(item) for item in store.list_batches()]}

@app.get('/api/archive/batches/{batch_id}/files/{filename}')
def download_archive_file(batch_id: str, filename: str) -> Response:
    store = get_store()
    if store is None: raise HTTPException(503, 'MongoDB is not configured or unavailable.')
    data = store.get_file(batch_id, filename)
    if data is None: raise HTTPException(404, 'Archived file not found.')
    safe_name = Path(filename).name
    return Response(data, media_type='application/octet-stream', headers={'Content-Disposition': f'attachment; filename="{safe_name}"'})

@app.put("/api/settings/pin")
def update_access_pin(payload: dict[str, str]) -> dict[str, bool]:
    new_pin = str(payload.get("new_pin", "")).strip()
    if len(new_pin) < 4 or len(new_pin) > 32:
        raise HTTPException(422, "PIN must contain between 4 and 32 characters.")
    store = get_store()
    if store is None:
        raise HTTPException(503, "Configure MongoDB to persist a new application PIN.")
    if not store.save_settings({"pin": new_pin}):
        raise HTTPException(500, "PIN could not be saved.")
    return {"saved": True}

@app.post("/api/converters/pdf/blob")
async def pdf_to_excel_blob(payload: dict[str, Any]) -> Response:
    raw, filename = await read_private_blob(payload, {".pdf"})
    try:
        files, summary = pdf_pipeline.process_pdf(
            raw, filename, bool(payload.get("only_data", True)),
            bool(payload.get("merge_same", True)), str(payload.get("prefix", "SML")),
            max(120, min(400, int(payload.get("dpi", 300)))),
        )
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for name, data in files.items():
                bundle.writestr(name, data)
            bundle.writestr("STK-ADJ-PDF-Summary.json", json.dumps(summary, ensure_ascii=False, indent=2))
        return Response(archive.getvalue(), media_type="application/zip",
                        headers={"Content-Disposition": 'attachment; filename="STK-ADJ-PDF-Exports.zip"',
                                 "X-STK-ADJ-Pages": str(summary["pages"]),
                                 "X-STK-ADJ-Invoice-Lines": str(summary["invoice_lines"]),
                                 "X-STK-ADJ-OCR-Pages": str(len(summary["ocr_pages"])),
                                 "X-STK-ADJ-Import-Withheld": str(summary["ocr_import_withheld"]).lower()})
    except Exception as exc:
        raise HTTPException(422, f"PDF processing failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/converters/image/blob/analyze")
async def analyze_image_blob(payload: dict[str, Any]) -> dict[str, Any]:
    raw, filename = await read_private_blob(payload, {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif"}, 20 * 1024 * 1024)
    try:
        frame, raw_text, dimensions = image_pipeline.analyze_image(raw, str(payload.get("mode", "Only Table")))
        return {"columns": list(frame.columns), "rows": json.loads(frame.to_json(orient="records")),
                "raw_text": raw_text, "width": dimensions[0], "height": dimensions[1],
                "source_name": Path(filename).stem}
    except Exception as exc:
        raise HTTPException(422, f"Image OCR failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/audit/master/blob")
async def audit_master_blob(payload: dict[str, Any]) -> dict[str, Any]:
    raw, filename = await read_private_blob(payload, {".csv"})
    upload = UploadFile(filename=filename, file=io.BytesIO(raw))
    return await audit_master(upload)


@app.post("/api/negative-stock/analyze/blob")
async def analyze_negative_stock_blob(payload: dict[str, Any]) -> dict[str, Any]:
    master_raw, master_name = await read_private_blob({"pathname": payload.get("master_pathname")}, {".csv"})
    negative_raw, negative_name = await read_private_blob({"pathname": payload.get("negative_pathname")}, {".xlsx", ".xls"})
    try:
        master = negative_stock.load_master(master_raw)
        negatives = negative_stock.load_negatives(negative_raw)
        threshold = float(payload.get("threshold", 0.8))
        candidates, combos = negative_stock.find_breaks(master, negatives, threshold, True)
        master_index = master.set_index("Item Barcode").to_dict("index")
        negative_map = dict(zip(negatives["bc"].astype(str), negatives["qty"]))
        if len(candidates):
            candidates["problems"] = candidates.apply(lambda row: "; ".join(negative_stock.validate(row, master_index, negative_map)), axis=1)
            candidates["use"] = True
        else:
            candidates["problems"] = pd.Series(dtype=str)
            candidates["use"] = pd.Series(dtype=bool)
        swaps = negative_stock.find_swaps(master, negatives, 0.85, 0.97, 0.25) if payload.get("include_swaps") else pd.DataFrame()
        session_id = None
        run_id = None
        store = get_store()
        if store:
            try:
                ok, sid = store.save_session(neg_df=negatives, source={"master_file": master_name, "negative_file": negative_name}, settings={"threshold": threshold}, cand_df=candidates, note="web analysis")
                if ok: session_id = sid
                ok_run, rid = store.save_run(categories=sorted(negatives["category"].dropna().astype(str).unique().tolist()), mode="bundle-break", settings={"threshold": threshold}, candidates_df=candidates, combos_df=combos, note="STK-ADJ Web")
                if ok_run: run_id = rid
            except Exception:
                pass
        records = lambda frame: [] if frame is None or frame.empty else json.loads(frame.to_json(orient="records"))
        return {"summary": {"master_items": int(len(master)), "negative_lines": int(len(negatives)),
                            "negative_value": round(float(negatives["val"].sum()), 2),
                            "candidate_count": int(len(candidates)), "combo_review_count": int(len(combos)),
                            "swap_count": int(len(swaps))},
                "candidates": records(candidates), "combos": records(combos), "swaps": records(swaps),
                "session_id": session_id, "run_id": run_id}
    except Exception as exc:
        raise HTTPException(422, f"Negative-stock analysis failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/layouts/scan/blob")
async def scan_layout_blob(payload: dict[str, Any]) -> dict[str, Any]:
    raw, _filename = await read_private_blob(payload, {".xlsx", ".xlsm"}, 25 * 1024 * 1024)
    try:
        return {"sheets": xlsx_template.sheet_names(raw), "layout": xlsx_template.scan(raw)}
    except Exception as exc:
        raise HTTPException(422, f"Template scan failed: {type(exc).__name__}: {exc}") from exc



@app.post("/api/layouts/fill/blob")
async def fill_layout_blob(payload: dict[str, Any]) -> Response:
    template, _filename = await read_private_blob({"pathname": payload.get("pathname")}, {".xlsx", ".xlsm"}, 25 * 1024 * 1024)
    try:
        output = xlsx_template.fill(template, payload["layout"], payload.get("header", {}),
                                    payload.get("rows", []), gp_values=payload.get("gp_values"),
                                    blanks=payload.get("blanks"), page_fit=bool(payload.get("page_fit", True)))
        return workbook_response(output, payload.get("filename", "completed-template.xlsx"))
    except Exception as exc:
        raise HTTPException(422, f"Template fill failed: {type(exc).__name__}: {exc}") from exc

