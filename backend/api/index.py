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

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from core import image_pipeline, item_templates, master_audit, matching_engine, negative_stock, pdf_pipeline, xlsx_template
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
        from vercel.blob import AsyncBlobClient
        client = AsyncBlobClient()
        metadata = await client.head(pathname)
        if metadata.size is not None and metadata.size > max_bytes:
            raise HTTPException(413, "File exceeds the processing size limit.")
        result = await client.get(pathname, access="private")
        if result is None or result.status_code != 200 or result.stream is None:
            raise HTTPException(404, "Private upload not found.")
        chunks = []
        total = 0
        async for chunk in result.stream:
            total += len(chunk)
            if total > max_bytes:
                raise HTTPException(413, "File exceeds the processing size limit.")
            chunks.append(chunk)
        return b"".join(chunks), Path(pathname).name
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


def _audit_result(raw: bytes, mapping: dict[str, Any] | None = None) -> dict[str, Any]:
    source_columns = list(master_audit.parse_csv(raw).columns)
    frame, detected, summary = master_audit.audit(raw, mapping)
    return {"mapping": detected, "source_columns": source_columns, "summary": summary, "rows": json.loads(frame.to_json(orient="records"))}


@app.post("/api/audit/master")
async def audit_master(file: UploadFile = File(...), mapping: str = Form("{}")) -> dict[str, Any]:
    raw = await read_upload(file, {".csv"})
    try:
        return _audit_result(raw, json.loads(mapping))
    except Exception as exc:
        raise HTTPException(422, f"Master audit failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/audit/master/blob")
async def audit_master_blob(payload: dict[str, Any]) -> dict[str, Any]:
    raw, _filename = await read_private_blob(payload, {".csv"})
    try:
        return _audit_result(raw, payload.get("mapping"))
    except Exception as exc:
        raise HTTPException(422, f"Master audit failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/audit/export")
def export_audit(payload: dict[str, Any]) -> Response:
    try:
        frame = pd.DataFrame(payload.get("rows", []))
        if frame.empty:
            raise HTTPException(400, "No audit rows to export.")
        data = master_audit.to_xlsx(frame)
        return workbook_response(data, "STK-ADJ-Master-Audit.xlsx")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Audit export failed: {type(exc).__name__}: {exc}") from exc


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
                            "units_short": round(float(negatives["qty"].sum()), 2),
                            "avg_per_line": round(float(negatives["val"].sum()) / max(len(negatives), 1), 2),
                            "candidate_count": int(len(candidates)), "combo_review_count": int(len(combos)),
                            "swap_count": int(len(swaps))},
                "by_category": records(negatives.groupby("category", dropna=False).agg(lines=("val", "size"), units=("qty", "sum"), value=("val", "sum")).reset_index().sort_values("value")),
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


@app.post("/api/negative-stock/verification/apply")
async def apply_negative_verification(
    file: UploadFile = File(...),
    candidates_json: str = Form(...),
) -> dict[str, Any]:
    raw = await read_upload(file, {".xlsx"})
    try:
        candidates = json.loads(candidates_json)
        verified = negative_stock.read_verification(raw)
        lookup = {}
        for record in verified.to_dict("records"):
            key = str(record.get("KEY", ""))
            lookup[key] = record
        updated = []
        for candidate in candidates:
            key = str(candidate.get("neg_bc", "")) + "|" + str(candidate.get("par_bc", ""))
            record = lookup.get(key, {})
            candidate["verified"] = bool(record.get("_verified", False))
            actual = record.get("ACTUAL SHELF QTY")
            remarks = record.get("STAFF REMARKS")
            candidate["actual_shelf_qty"] = None if pd.isna(actual) else actual
            candidate["staff_remarks"] = None if pd.isna(remarks) else remarks
            updated.append(candidate)
        return {"candidates": updated,
                "verified_count": sum(1 for row in updated if row.get("verified")),
                "rejected_count": sum(1 for row in updated if (str(row.get("neg_bc", "")) + "|" + str(row.get("par_bc", ""))) in lookup and not row.get("verified"))}
    except Exception as exc:
        raise HTTPException(422, f"Verification import failed: {type(exc).__name__}: {exc}") from exc



@app.post("/api/negative-stock/manual-pair")
async def add_manual_negative_pair(payload: dict[str, Any]) -> dict[str, Any]:
    master_raw, _ = await read_private_blob({"pathname": payload.get("master_pathname")}, {".csv"})
    negative_raw, _ = await read_private_blob({"pathname": payload.get("negative_pathname")}, {".xlsx", ".xls"})
    try:
        master = negative_stock.load_master(master_raw)
        negatives = negative_stock.load_negatives(negative_raw)
        source_barcode = str(payload.get("source_barcode", "")).strip()
        target_barcode = str(payload.get("target_barcode", "")).strip()
        source = master.set_index("Item Barcode").to_dict("index").get(source_barcode)
        target = master.set_index("Item Barcode").to_dict("index").get(target_barcode)
        if source is None: raise HTTPException(422, "Source barcode not in masterlist.")
        if target is None: raise HTTPException(422, "Target barcode not in masterlist.")
        if source_barcode == target_barcode: raise HTTPException(422, "Source and target barcodes must be different.")
        negative_map = dict(zip(negatives["bc"].astype(str), negatives["qty"]))
        candidate = {
            "par_bc": source_barcode, "par_desc": source["Item Name"],
            "par_cost": 0.0 if pd.isna(source["cost"]) else float(source["cost"]), "par_stock": 0.0 if pd.isna(source["stock"]) else float(source["stock"]),
            "neg_bc": target_barcode, "neg_desc": target["Item Name"],
            "neg_qty": float(negative_map.get(target_barcode, 0)),
            "neg_val": 0.0, "conv": float(payload.get("conversion", 1)),
            "outers_needed": float(payload.get("outer_qty", 1)),
            "kind": "Manual", "category": "MANUAL", "problems": "",
            "use": True, "verified": False,
        }
        if candidate["conv"] <= 0 or candidate["outers_needed"] <= 0:
            raise HTTPException(422, "Outer quantity and conversion must be greater than zero.")
        return {"candidate": candidate}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Manual pair failed: {type(exc).__name__}: {exc}") from exc



@app.get("/api/item-templates")
def list_item_templates(kind: str | None = None) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    return {"items": [_mongo_json(item) for item in store.list_templates(kind=kind)]}


@app.post("/api/item-templates/save")
def save_item_template(payload: dict[str, Any]) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    try:
        kind = str(payload["kind"])
        header = payload.get("header", {})
        rows = payload.get("rows", [])
        from datetime import datetime
        try:
            date_key = datetime.fromisoformat(str(header.get("date", ""))).strftime("%d%m%y")
        except Exception:
            date_key = re.sub(r"[^0-9]", "", str(header.get("date", "")))[-6:] or "000000"
        ref = str(payload.get("ref") or store.next_template_ref(kind, date_key))
        filename = str(payload.get("filename") or (ref + ".pdf"))
        pdf = item_templates.build_pdf(kind, header, rows, ref=ref)
        ok, result = store.save_template(kind=kind, ref=ref, header=header, rows=rows, pdf=pdf, filename=filename, note=str(payload.get("note", "")))
        if not ok: raise HTTPException(500, str(result))
        return {"saved": True, "id": result, "ref": ref, "filename": filename}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(422, f"Template save failed: {type(exc).__name__}: {exc}") from exc


@app.get("/api/item-templates/{template_id}")
def get_item_template(template_id: str) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    item = store.get_template(template_id)
    if item is None: raise HTTPException(404, "Saved item template not found.")
    item.pop("pdf", None)
    return _mongo_json(item)


@app.get("/api/item-templates/{template_id}/pdf")
def get_item_template_pdf(template_id: str) -> Response:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    item = store.get_template(template_id)
    if item is None or not item.get("pdf"): raise HTTPException(404, "Saved PDF not found.")
    filename = Path(item.get("filename") or "item-template.pdf").name
    return Response(item["pdf"], media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.delete("/api/item-templates/{template_id}")
def delete_item_template(template_id: str) -> dict[str, bool]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    if not store.delete_template(template_id): raise HTTPException(404, "Template could not be deleted.")
    return {"deleted": True}



@app.get("/api/layouts/saved")
def list_saved_layouts() -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    return {"items": [_mongo_json(item) for item in store.list_layouts()]}


@app.post("/api/layouts/save")
async def save_layout(payload: dict[str, Any]) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    workbook, filename = await read_private_blob({"pathname": payload.get("pathname")}, {".xlsx", ".xlsm"}, 25 * 1024 * 1024)
    kind = str(payload.get("kind", ""))
    if kind not in {"creation", "activation", "description"}:
        raise HTTPException(422, "Layout kind must be creation, activation or description.")
    ok, result = store.save_layout(kind=kind, layout=payload.get("layout", {}),
                                   workbook=workbook, filename=filename,
                                   note=str(payload.get("note", "")))
    if not ok: raise HTTPException(500, str(result))
    return {"saved": True, "kind": kind, "filename": filename}


@app.get("/api/layouts/saved/{kind}")
def get_saved_layout(kind: str) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    item = store.get_layout(kind)
    if item is None: raise HTTPException(404, "Saved layout not found.")
    return {"kind": item.get("kind"), "layout": item.get("layout", {}),
            "filename": item.get("filename"), "note": item.get("note"),
            "at": item.get("at").isoformat() if item.get("at") else None}


@app.post("/api/layouts/fill/saved/{kind}")
def fill_saved_layout(kind: str, payload: dict[str, Any]) -> Response:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    item = store.get_layout(kind)
    if item is None or not item.get("workbook"): raise HTTPException(404, "Saved layout workbook not found.")
    try:
        output = xlsx_template.fill(item["workbook"], payload.get("layout", item.get("layout", {})),
                                    payload.get("header", {}), payload.get("rows", []),
                                    gp_values=payload.get("gp_values"), blanks=payload.get("blanks"),
                                    page_fit=bool(payload.get("page_fit", True)))
        return workbook_response(output, payload.get("filename", "completed-template.xlsx"))
    except Exception as exc:
        raise HTTPException(422, f"Saved template fill failed: {type(exc).__name__}: {exc}") from exc


@app.delete("/api/layouts/saved/{kind}")
def delete_saved_layout(kind: str) -> dict[str, bool]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    if not store.delete_layout(kind): raise HTTPException(404, "Saved layout could not be deleted.")
    return {"deleted": True}



@app.get("/api/archive/runs/{run_id}")
def archive_run(run_id: str) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    item = store.get_run(run_id)
    if item is None: raise HTTPException(404, "Matching run not found.")
    return _mongo_json(item)


@app.get("/api/archive/snapshots/{snapshot_id}")
def archive_snapshot(snapshot_id: str) -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    item = store.get_snapshot(snapshot_id)
    if item is None: raise HTTPException(404, "Snapshot not found.")
    return _mongo_json(item)


@app.delete("/api/archive/batches/{batch_id}")
def delete_archive_batch(batch_id: str) -> dict[str, bool]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    if not store.delete_batch(batch_id): raise HTTPException(404, "Batch could not be deleted.")
    return {"deleted": True}



@app.get("/api/settings/storage")
def storage_status() -> dict[str, Any]:
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    rows, total = store.storage()
    settings = store.get_settings()
    for row in rows:
        row["expired_count"] = store.count_older(row["key"], settings.get("keep_" + row["key"], 0))
        if row.get("oldest"): row["oldest"] = row["oldest"].isoformat()
        if row.get("newest"): row["newest"] = row["newest"].isoformat()
    return {"collections": rows, "bytes": total}


@app.post("/api/settings/prune")
def prune_storage(payload: dict[str, Any]) -> dict[str, Any]:
    if payload.get("confirm") is not True:
        raise HTTPException(400, "Explicit confirmation is required.")
    store = get_store()
    if store is None: raise HTTPException(503, "MongoDB is not configured or unavailable.")
    return {"deleted": store.prune_all()}

