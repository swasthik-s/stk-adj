from __future__ import annotations

import datetime
import io
import json
import zipfile
import os
import re
import secrets
import sys
import time
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from starlette.middleware.gzip import GZipMiddleware

BACKEND = Path(__file__).resolve().parent
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from core import access, catalogue, db_config, image_pipeline, image_search, item_templates, local_db, master_audit, master_data, matching_engine, migrate, negative_stock, pdf_pipeline, sync_worker, xlsx_template
from core import mesh_http, node_identity
from core.intel import VERIFIED_TYPES, Intel
from core.mongo_store import MongoStore
from core.pg_store import PgStore

app = FastAPI(title="STK-ADJ API", version="2.0.0")
# The item list is large JSON. gzip cuts the transfer size by more than 10x.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=1)


MAX_UPLOAD_BYTES = 50 * 1024 * 1024


# One client per connection string. The Database page can change it while the
# service keeps running, so the cache is keyed by the address it was built for.
_STORE: dict[str, Any] = {"key": None, "store": None}
_LOCAL_PING: dict[str, Any] = {"uri": "", "at": 0.0, "ok": False}


def local_ok(uri: str, ttl: float = 5.0) -> bool:
    """True when the local PostgreSQL answers. Cached for a few seconds."""
    if not uri or db_config.engine(uri) != "postgres":
        return False
    now = time.time()
    if _LOCAL_PING["uri"] == uri and now - _LOCAL_PING["at"] < ttl:
        return bool(_LOCAL_PING["ok"])
    ok = False
    try:
        import psycopg

        with psycopg.connect(uri, connect_timeout=1) as conn:
            conn.execute("select 1")
        ok = True
    except Exception:
        ok = False
    _LOCAL_PING.update(uri=uri, at=now, ok=ok)
    return ok


def active_uri(config: dict[str, Any] | None = None) -> str:
    """The connection the app reads and writes: local PostgreSQL first, else
    the configured master (Supabase)."""
    config = config or db_config.load()
    local = str(config.get("local_uri") or "")
    if local and local_ok(local):
        return local
    if config["mode"] == "cloud" and config.get("uri"):
        return str(config["uri"])
    return ""


def open_store(uri: str, database: str) -> Any:
    """One client for the current connection string, either database type."""
    engine = db_config.engine(uri)
    key = f"{engine}|{uri}|{database}"
    if _STORE["key"] != key:
        _STORE["key"] = key
        _STORE["store"] = None
        if uri:
            try:
                store = (PgStore(uri, timeout=10) if engine == "postgres"
                         else MongoStore(uri, database, timeout_ms=3500))
                store.ensure_indexes()
                _STORE["store"] = store
            except Exception:
                _STORE["store"] = None
    return _STORE["store"]


def any_store() -> Any:
    """Either database type: PostgreSQL holds items, MongoDB holds the archive."""
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        return None
    return open_store(uri, config["database"])


def get_store() -> Any:
    """MongoDB only. The archive, settings and templates need MongoDB."""
    config = db_config.load()
    if config["mode"] != "cloud" or not config["uri"]:
        return None
    if db_config.engine(config["uri"]) != "mongo":
        return None
    return any_store()


def item_store() -> Any:
    """The item master needs PostgreSQL. Mongo alone cannot hold it."""
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        raise HTTPException(
            503, "No database is set. Open Database and connect Supabase first.")
    if db_config.engine(uri) != "postgres":
        raise HTTPException(
            422, "Saving items needs a PostgreSQL (Supabase) connection string.")
    store = any_store()
    if store is None:
        raise HTTPException(
            503, "The database connection failed. Check the connection string.")
    return store


def mask_uri(uri: str) -> str:
    """Hide the password when the address is shown in a summary."""
    if "://" not in uri:
        return uri
    head, tail = uri.split("://", 1)
    if "@" not in tail:
        return uri
    credentials, host = tail.split("@", 1)
    user = credentials.split(":", 1)[0]
    return f"{head}://{user}:***@{host}"


def database_state() -> dict[str, Any]:
    config = db_config.load()
    local_uri = str(config.get("local_uri") or "")
    active = active_uri(config)
    sync = sync_worker.status()
    state: dict[str, Any] = {
        "mode": config["mode"],
        "uri": config["uri"],
        "database": config["database"],
        "local_uri": local_uri,
        "active": mask_uri(active),
        "using_local": bool(active) and active == local_uri,
        "connected": False,
        "detail": "",
        "stats": None,
        "engine": db_config.engine(active) if active else "",
        "local": local_db.status(),
        "sync": sync,
        "tables": sync.get("tables"),
    }
    if not active:
        state["detail"] = (
            "Offline. The app keeps its work on this PC and uses no database. "
            "Archive, saved settings and report history need cloud storage."
            if config["mode"] == "offline"
            else "Add a database connection string to start saving records."
        )
        return state
    store = open_store(active, config["database"])
    if store is None:
        state["detail"] = "The connection string is not valid. Check it and try again."
        return state
    if state["using_local"]:
        state["connected"] = True
        detail = "Working on the local PostgreSQL (fast, works offline). "
        if sync.get("cloud") == "connected":
            detail += "Supabase sync is on."
        else:
            detail += str(sync.get("cloud_detail") or "")
        state["detail"] = detail.strip()
    else:
        ok, detail = store.check()
        state["connected"] = bool(ok)
        state["detail"] = detail
    if state["connected"]:
        try:
            if state["engine"] == "postgres":
                state["stats"] = {"items": store.count_items()}
            else:
                state["stats"] = {
                    "runs": store.runs.estimated_document_count(),
                    "batches": store.batches.estimated_document_count(),
                    "templates": store.templates.estimated_document_count(),
                }
        except Exception:
            state["stats"] = None
    return state


async def read_upload(file: UploadFile, allowed: set[str]) -> bytes:
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in allowed:
        raise HTTPException(415, f"Unsupported file type: {suffix or 'unknown'}")
    raw = await file.read()
    if not raw:
        raise HTTPException(400, "The uploaded file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Files must be 50 MB or smaller.")
    return raw



def workbook_response(data: bytes, filename: str) -> Response:
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


MEDIA_TYPES = {
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".csv": "text/csv",
    ".txt": "text/plain",
    ".json": "application/json",
    ".zip": "application/zip",
}

# Finished PDF bundles wait in memory so a single download can be picked from
# the ZIP without processing the PDF again. Nothing is written to disk.
PDF_RESULTS: dict[str, dict[str, Any]] = {}
PDF_RESULT_TTL = 2 * 60 * 60
PDF_RESULT_LIMIT = 6


def remember_pdf_result(archive: bytes, files: dict[str, bytes],
                        summary: dict[str, Any], preview: dict[str, Any]) -> str:
    token = secrets.token_urlsafe(12)
    now = time.time()
    for key in [key for key, value in PDF_RESULTS.items() if now - value["created"] > PDF_RESULT_TTL]:
        PDF_RESULTS.pop(key, None)
    while len(PDF_RESULTS) >= PDF_RESULT_LIMIT:
        PDF_RESULTS.pop(next(iter(PDF_RESULTS)))
    PDF_RESULTS[token] = {"archive": archive, "files": files, "summary": summary,
                          "preview": preview, "created": now}
    return token


def pdf_result(token: str) -> dict[str, Any]:
    entry = PDF_RESULTS.get(token)
    if entry is None:
        raise HTTPException(404, "This PDF result has expired. Process the file again.")
    return entry


def file_response(data: bytes, filename: str) -> Response:
    media = MEDIA_TYPES.get(Path(filename).suffix.lower(), "application/octet-stream")
    safe = Path(filename).name
    return Response(content=data, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="{safe}"'})


@app.get("/api/health")
def health() -> dict[str, Any]:
    state = database_state()
    if state["mode"] == "offline":
        database = "offline"
    elif not state["uri"]:
        database = "not_configured"
    else:
        database = "connected" if state["connected"] else "unavailable"
    return {"ok": True, "service": "stk-adj-api", "version": "2.0.0", "database": database,
            "mode": state["mode"]}


@app.get("/api/database")
def read_database() -> dict[str, Any]:
    return database_state()


@app.post("/api/database/test")
def test_database(payload: dict[str, Any]) -> dict[str, Any]:
    mode = str(payload.get("mode") or "cloud")
    if mode == "offline":
        return {"ok": True, "detail": "Offline needs no connection."}
    uri = str(payload.get("uri") or "").strip()
    name = str(payload.get("database") or "").strip() or "stockadj"
    if not uri:
        return {"ok": False, "detail": "Add the connection string first."}
    try:
        store = (PgStore(uri, timeout=10) if db_config.engine(uri) == "postgres"
                 else MongoStore(uri, name, timeout_ms=5000))
        ok, detail = store.check()
        return {"ok": bool(ok), "detail": detail}
    except Exception as exc:
        return {"ok": False, "detail": f"{type(exc).__name__}: {exc}"}


@app.put("/api/database")
def write_database(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    require_access(request, "admin", "database")
    mode = str(payload.get("mode") or "").strip().lower()
    if mode not in db_config.MODES:
        raise HTTPException(422, "Choose offline or cloud.")
    uri = str(payload.get("uri") or "").strip()
    name = str(payload.get("database") or "").strip() or "stockadj"
    if mode == "cloud" and not uri:
        raise HTTPException(422, "Add the database connection string.")
    db_config.save({"mode": mode, "uri": uri, "database": name})
    sync_worker.wake()
    return database_state()


@app.get("/api/sync")
def read_sync() -> dict[str, Any]:
    """Local to Supabase sync status: queue, last cycle, last error."""
    return sync_worker.status()


@app.post("/api/sync/run")
def run_sync(request: Request) -> dict[str, Any]:
    """Run one sync cycle now: build Supabase tables, send and pull changes."""
    require_access(request, "admin", "database")
    return sync_worker.run_once()


@app.get("/api/items")
def list_items() -> dict[str, Any]:
    """The item master. `database` tells the browser whether this is real."""
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        return {"ok": False, "database": "offline", "items": [],
                "detail": "No database is set. Items stay on this PC."}
    if db_config.engine(uri) != "postgres":
        return {"ok": False, "database": "unsupported", "items": [],
                "detail": "Items need a PostgreSQL (Supabase) connection string."}
    store = any_store()
    if store is None:
        return {"ok": False, "database": "unavailable", "items": [],
                "detail": "The database connection failed."}
    try:
        return {"ok": True, "database": "connected",
                "items": store.load_items(), "detail": ""}
    except Exception as exc:
        raise HTTPException(
            502, f"Could not read items: {type(exc).__name__}: {exc}") from exc


@app.put("/api/items")
def write_items(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Save the full item list. Rows that are gone from the list are removed."""
    require_access(request, "manage", "catalogue")
    items = payload.get("items")
    if not isinstance(items, list):
        raise HTTPException(422, "Send the items as a list.")
    try:
        saved = item_store().replace_items(items)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            502, f"Could not save items: {type(exc).__name__}: {exc}") from exc
    return {"ok": True, "saved": saved}


@app.post("/api/items")
def add_items(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Add or change some items, and keep every other row as it is."""
    require_access(request, "manage", "catalogue")
    items = payload.get("items")
    if not isinstance(items, list):
        raise HTTPException(422, "Send the items as a list.")
    try:
        saved = item_store().upsert_items(items)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            502, f"Could not save items: {type(exc).__name__}: {exc}") from exc
    return {"ok": True, "saved": saved}


@app.delete("/api/items/{item_id}")
def delete_item(item_id: str, request: Request) -> dict[str, Any]:
    require_access(request, "manage", "catalogue")
    try:
        return {"ok": True, "deleted": item_store().delete_item(item_id)}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            502, f"Could not delete the item: {type(exc).__name__}: {exc}") from exc


# ---------- Item master sheet engine ----------
# Groups one main barcode with its child barcodes. Reads and writes the
# local PostgreSQL first; the sync worker mirrors the rows to Supabase.

def master_uri() -> str:
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        raise HTTPException(
            503, "No database is set. Open Database and connect Supabase first.")
    if db_config.engine(uri) != "postgres":
        raise HTTPException(
            422, "The item master needs a PostgreSQL (Supabase) connection string.")
    return uri


def master_call(action, *args, **kwargs):
    try:
        return action(*args, **kwargs)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        name = type(exc).__name__
        if name in {"UndefinedTable", "UndefinedColumn"}:
            raise HTTPException(
                503,
                "The item master tables are not built yet. Open Database and press Build tables.",
            ) from exc
        raise HTTPException(502, f"The item master query failed: {name}: {exc}") from exc


@app.post("/api/master/import")
def master_import(request: Request, file: UploadFile = File(...), mode: str = Form("replace")) -> dict[str, Any]:
    """Upload the whole master sheet. Groups multi-barcode items, then saves."""
    require_access(request, "manage", "catalogue")
    uri = master_uri()
    raw = file.file.read()
    if not raw:
        raise HTTPException(422, "The file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "The file is larger than 50 MB.")
    return master_call(master_data.import_sheet, uri, raw, file.filename or "sheet.xlsx", mode)


@app.get("/api/master/tree")
def master_tree() -> dict[str, Any]:
    return master_call(master_data.tree, master_uri())


@app.get("/api/master/items")
def master_items(q: str = "", category: str = "", group: str = "", brand: str = "",
                 view: str = "all", page: int = 1, size: int = 50) -> dict[str, Any]:
    return master_call(master_data.list_items, master_uri(), q, category, group, brand, view, page, size)


@app.get("/api/master/item")
def master_item(barcode: str = "", item_no: str = "") -> dict[str, Any]:
    return master_call(master_data.detail, master_uri(), barcode, item_no)


@app.post("/api/master/item")
def master_save(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    require_access(request, "manage", "catalogue")
    return master_call(master_data.save_row, master_uri(), payload)


@app.delete("/api/master/item/{barcode}")
def master_delete(barcode: str, request: Request) -> dict[str, Any]:
    require_access(request, "manage", "catalogue")
    return master_call(master_data.delete_row, master_uri(), barcode)


# ---------- Inventory intelligence ----------
# Every route here reads the Supabase tables named in backend/migrations.
# When a table is missing the route says which one, and the screen warns.

def intel() -> Intel:
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        raise HTTPException(503, "No database is set. Open Database and connect Supabase first.")
    if db_config.engine(uri) != "postgres":
        raise HTTPException(422, "Inventory intelligence needs a PostgreSQL (Supabase) connection string.")
    return Intel(uri)


def intel_call(action, *args, **kwargs):
    """Run one query and turn a missing table into a clear 503."""
    try:
        return action(*args, **kwargs)
    except HTTPException:
        raise
    except Exception as exc:
        name = type(exc).__name__
        if name in {"UndefinedTable", "UndefinedColumn"}:
            raise HTTPException(
                503,
                "The Stox tables are not in Supabase yet. Open System health and apply the Stox migration.",
            ) from exc
        raise HTTPException(502, f"The database query failed: {name}: {exc}") from exc


@app.get("/api/intel/status")
def intel_status() -> dict[str, Any]:
    return intel_call(intel().status)


@app.post("/api/intel/migrate")
def intel_migrate() -> dict[str, Any]:
    """Build every table in the local PostgreSQL and in Supabase."""
    config = db_config.load()
    local_uri = str(config.get("local_uri") or "")
    cloud_uri = str(config.get("uri") or "") if config["mode"] == "cloud" else ""
    has_local = bool(local_uri) and db_config.engine(local_uri) == "postgres"
    has_cloud = bool(cloud_uri) and db_config.engine(cloud_uri) == "postgres"
    if not has_local and not has_cloud:
        raise HTTPException(503, "No PostgreSQL database is set. Open Database and connect Supabase first.")
    result = migrate.apply_all(config)
    sync_worker.wake()
    return result


@app.get("/api/intel/branches")
def intel_branches() -> list[dict[str, Any]]:
    return intel_call(intel().branches)


@app.get("/api/intel/verified-types")
def intel_verified_types() -> dict[str, Any]:
    return {"types": VERIFIED_TYPES}


@app.get("/api/intel/items")
def intel_items(q: str = "", page: int = 1, size: int = 50, missing: str = "") -> dict[str, Any]:
    return intel_call(intel().items, q, page, size, missing)


@app.get("/api/intel/barcodes")
def intel_barcodes(q: str = "", page: int = 1, size: int = 50) -> dict[str, Any]:
    return intel_call(intel().barcodes, q, page, size)


@app.get("/api/intel/items/{item_key}")
def intel_item(item_key: str) -> dict[str, Any]:
    result = intel_call(intel().item_profile, item_key)
    if result is None:
        raise HTTPException(404, "This item is not in the product master.")
    return result


@app.get("/api/intel/movements")
def intel_movements(txn_type: str = "", branch: str = "", since: str = "",
                    until: str = "", q: str = "", page: int = 1, size: int = 50) -> dict[str, Any]:
    return intel_call(intel().movements, txn_type, branch, since, until, q, page, size)


@app.get("/api/intel/reconciliation")
def intel_reconciliation(report_date: str = "", branch: str = "", page: int = 1,
                         size: int = 100, status: str = "", q: str = "") -> dict[str, Any]:
    day = report_date.strip() or datetime.date.today().isoformat()
    if not branch.strip():
        return {"summary": {"lines": 0, "matched": 0, "variance": 0, "incomplete": 0,
                            "variance_value": 0, "variance_units": 0},
                "total": 0, "page": 1, "size": size, "rows": [],
                "report_date": day, "branch_code": "",
                "detail": "Choose a branch. The reconciliation compares one branch for one day."}
    result = intel_call(intel().reconciliation_preview, day, branch, page, size, status, q)
    if result["summary"]["lines"] == 0:
        result["detail"] = (
            "No stock snapshot or transaction exists for this branch and day, "
            "so there is nothing to reconcile."
        )
    return result


@app.post("/api/intel/reconciliation/run")
def intel_reconciliation_run(payload: dict[str, Any]) -> dict[str, Any]:
    day = str(payload.get("report_date") or "").strip() or datetime.date.today().isoformat()
    branch = str(payload.get("branch") or "").strip()
    if not branch:
        raise HTTPException(422, "Choose a branch first.")
    result = intel_call(intel().run_reconciliation, day, branch)
    if int(result.get("summary", {}).get("lines") or 0) > 0:
        # The run is committed. Copy the fact to the node event log when this
        # PC is a mesh node; an unconfigured node sends nothing.
        mesh_note("reconciliation", result["id"], "saved", {
            "report_date": result.get("report_date"),
            "branch_code": result.get("branch_code"),
            "summary": result.get("summary"),
        }, document_id=f"recon:{branch}:{day}", document_version=1)
    return result


@app.get("/api/intel/reconciliation/runs")
def intel_reconciliation_runs(page: int = 1, size: int = 25) -> dict[str, Any]:
    return intel_call(intel().runs, page, size)


@app.get("/api/intel/reconciliation/runs/{run_id}")
def intel_reconciliation_run_lines(run_id: str, status: str = "", q: str = "",
                                   page: int = 1, size: int = 100) -> dict[str, Any]:
    return intel_call(intel().run_lines, run_id, status, q, page, size)


@app.post("/api/intel/detect")
def intel_detect() -> dict[str, Any]:
    return intel_call(intel().detect)


@app.get("/api/intel/issues")
def intel_issues(kind: str = "", code: str = "", branch: str = "", q: str = "",
                 page: int = 1, size: int = 50) -> dict[str, Any]:
    return intel_call(intel().issues, kind, code, branch, q, page, size)


@app.get("/api/intel/report")
def intel_report(kind: str = "daily-reconciliation", branch: str = "",
                 limit: int = 500) -> dict[str, Any]:
    if kind not in Intel.REPORT_KINDS:
        raise HTTPException(422, f"Unknown report: {kind}")
    return intel_call(intel().report, kind, branch, limit)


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
        preview = summary.pop("preview", None) or {"columns": [], "rows": []}
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for name, data in files.items():
                bundle.writestr(name, data)
            bundle.writestr("STK-ADJ-PDF-Summary.json", json.dumps(summary, ensure_ascii=False, indent=2))
        token = remember_pdf_result(archive.getvalue(), files, summary, preview)
        return Response(
            archive.getvalue(), media_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="STK-ADJ-PDF-Exports.zip"',
                     "X-STK-ADJ-Token": token,
                     "X-STK-ADJ-Pages": str(summary["pages"]),
                     "X-STK-ADJ-Invoice-Lines": str(summary["invoice_lines"]),
                     "X-STK-ADJ-OCR-Pages": str(len(summary["ocr_pages"])),
                     "X-STK-ADJ-Import-Withheld": str(summary["ocr_import_withheld"]).lower()},
        )
    except Exception as exc:
        raise HTTPException(422, f"PDF processing failed: {type(exc).__name__}: {exc}") from exc


@app.get("/api/converters/pdf/result/{token}")
def pdf_result_details(token: str) -> dict[str, Any]:
    entry = pdf_result(token)
    return {
        "files": [{"name": name, "size": len(data)} for name, data in sorted(entry["files"].items())],
        "summary": entry["summary"],
        "preview": entry["preview"],
    }


@app.get("/api/converters/pdf/result/{token}/download")
def pdf_result_download(token: str, name: str = "all") -> Response:
    entry = pdf_result(token)
    if name in {"", "all"}:
        return file_response(entry["archive"], "STK-ADJ-PDF-Exports.zip")
    data = entry["files"].get(name)
    if data is None:
        raise HTTPException(404, "That file is not part of this result.")
    return file_response(data, name)


@app.post("/api/converters/text/analyze")
def analyze_text(payload: dict[str, Any]) -> dict[str, Any]:
    text = str(payload.get("text", ""))
    if not text.strip():
        raise HTTPException(400, "Paste some text first.")
    if len(text) > 2_000_000:
        raise HTTPException(413, "Pasted text must be 2 million characters or less.")
    try:
        frame, raw_text = image_pipeline.analyze_text(text, str(payload.get("mode", "Only Table")))
        return {"columns": list(frame.columns),
                "rows": json.loads(frame.to_json(orient="records")),
                "raw_text": raw_text, "source_name": "pasted-text"}
    except Exception as exc:
        raise HTTPException(422, f"Text parsing failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/catalogue/parse")
async def parse_catalogue(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await read_upload(file, {".csv", ".txt", ".xlsx", ".xls", ".xlsm"})
    try:
        return catalogue.read_table(raw, file.filename or "master.csv")
    except Exception as exc:
        raise HTTPException(422, f"Catalogue import failed: {type(exc).__name__}: {exc}") from exc


@app.get("/api/catalogue/image-search")
def catalogue_image_search(name: str = "", brand: str = "", q: str = "", limit: int = 12) -> dict[str, Any]:
    if not name.strip() and not q.strip():
        raise HTTPException(400, "Send a product name or a search description.")
    return image_search.search_images(name.strip(), brand.strip(), q.strip(), max(4, min(24, limit)))


@app.get("/api/catalogue/image")
def catalogue_image(barcode: str = "", name: str = "") -> dict[str, Any]:
    if not barcode.strip() and not name.strip():
        raise HTTPException(400, "Send a barcode or a product name.")
    try:
        return catalogue.find_product_images(barcode.strip(), name.strip())
    except Exception as exc:
        raise HTTPException(502, f"Image lookup failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/catalogue/workbook")
def catalogue_workbook(payload: dict[str, Any]) -> Response:
    try:
        columns = payload.get("columns") or None
        frame = pd.DataFrame(payload.get("rows", []), columns=columns)
        stem = re.sub(r"[^A-Za-z0-9_-]+", "_", str(payload.get("filename", "masterlist")))[:48] or "masterlist"
        return workbook_response(catalogue.xlsx_bytes(frame), stem + ".xlsx")
    except Exception as exc:
        raise HTTPException(422, f"Workbook export failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/copilot")
def copilot(payload: dict[str, Any]) -> dict[str, Any]:
    """Ask an OpenAI-compatible model about the catalogue snapshot.

    Nothing is invented: the model only sees the aggregate figures and the
    short item lists the browser sends. Any OpenAI-compatible server works,
    including a local Ollama at http://127.0.0.1:11434/v1.
    """
    import urllib.request

    key = os.getenv("OPENAI_API_KEY", "").strip()
    base = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    if not key and "127.0.0.1" not in base and "localhost" not in base:
        return {"configured": False,
                "answer": "Set OPENAI_API_KEY in .env.local, or point OPENAI_BASE_URL at a local model such as "
                          "http://127.0.0.1:11434/v1 with OPENAI_MODEL=llama3.2.",
                "model": model}

    question = str(payload.get("question", "")).strip()
    if not question:
        raise HTTPException(400, "Ask a question first.")
    snapshot = str(payload.get("context", ""))[:12000]
    system = ("You are the STK-ADJ inventory analyst. Answer from the snapshot only. "
              "Never invent a price, cost or quantity. If the snapshot has no answer, say so. "
              "Be brief, use AED for money and name the items you refer to.\n\nCATALOGUE SNAPSHOT:\n" + snapshot)
    body = json.dumps({"model": model, "temperature": 0.2, "max_tokens": 700,
                       "messages": [{"role": "system", "content": system},
                                    {"role": "user", "content": question}]}).encode("utf-8")
    request = urllib.request.Request(
        f"{base}/chat/completions", data=body, method="POST",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key or 'local'}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            data = json.loads(response.read().decode("utf-8", "replace"))
        answer = (data.get("choices") or [{}])[0].get("message", {}).get("content", "").strip()
        return {"configured": True, "answer": answer or "The model returned an empty answer.", "model": model}
    except Exception as exc:
        raise HTTPException(502, f"AI request failed: {type(exc).__name__}: {exc}") from exc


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
        stem = re.sub(r"[^A-Za-z0-9_-]+", "_", str(payload.get("filename", "image")))[:48] or "image"
        raw_text = str(payload.get("raw_text", ""))
        fmt = str(payload.get("format", "zip")).strip().lower()
        if fmt == "xlsx":
            return workbook_response(image_pipeline.xlsx_bytes(frame), stem + ".xlsx")
        if fmt == "csv":
            return file_response(frame.to_csv(index=False).encode("utf-8-sig"), stem + ".csv")
        if fmt == "txt":
            return file_response(frame.to_csv(index=False, sep="\t").encode("utf-8"), stem + ".txt")
        if fmt == "raw":
            return file_response(raw_text.encode("utf-8"), stem + "_raw.txt")
        if fmt != "zip":
            raise HTTPException(422, f"Unknown export format: {fmt}")
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as bundle:
            bundle.writestr(stem + ".xlsx", image_pipeline.xlsx_bytes(frame))
            bundle.writestr(stem + ".csv", frame.to_csv(index=False).encode("utf-8-sig"))
            bundle.writestr(stem + ".txt", frame.to_csv(index=False, sep="\\t").encode("utf-8"))
            bundle.writestr(stem + "_raw.txt", raw_text.encode("utf-8"))
        return Response(output.getvalue(), media_type="application/zip",
                        headers={"Content-Disposition": 'attachment; filename="STK-ADJ-Image-Exports.zip"'})
    except HTTPException:
        raise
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
    settings = store.get_settings()
    settings.pop("pin", None)
    return settings


@app.put("/api/settings")
def write_settings(payload: dict[str, Any], request: Request) -> dict[str, bool]:
    require_access(request, "manage", "settings")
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
        by_category = negatives.groupby("category", dropna=False).agg(
            lines=("val", "size"), units=("qty", "sum"), value=("val", "sum")
        ).reset_index().sort_values("value")
        return {
            "summary": {
                "master_items": int(len(master)),
                "negative_lines": int(len(negatives)),
                "negative_value": round(float(negatives["val"].sum()), 2),
                "units_short": round(float(negatives["qty"].sum()), 2),
                "avg_per_line": round(float(negatives["val"].sum()) / max(len(negatives), 1), 2),
                "candidate_count": int(len(candidates)),
                "combo_review_count": int(len(combos)),
                "swap_count": int(len(swaps)),
            },
            "by_category": records(by_category),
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
async def add_manual_negative_pair(
    master_file: UploadFile = File(...),
    negative_file: UploadFile = File(...),
    source_barcode: str = Form(""),
    target_barcode: str = Form(""),
    outer_qty: float = Form(1),
    conversion: float = Form(1),
) -> dict[str, Any]:
    master_raw = await read_upload(master_file, {".csv"})
    negative_raw = await read_upload(negative_file, {".xlsx", ".xls"})
    try:
        master = negative_stock.load_master(master_raw)
        negatives = negative_stock.load_negatives(negative_raw)
        source_barcode = str(source_barcode).strip()
        target_barcode = str(target_barcode).strip()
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
            "neg_val": 0.0, "conv": float(conversion),
            "outers_needed": float(outer_qty),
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
async def save_layout(
    workbook: UploadFile = File(...),
    kind: str = Form(""),
    layout: str = Form("{}"),
    note: str = Form(""),
) -> dict[str, Any]:
    store = get_store()
    if store is None:
        raise HTTPException(503, "MongoDB is not configured or unavailable.")
    raw = await read_upload(workbook, {".xlsx", ".xlsm"})
    if kind not in {"creation", "activation", "description"}:
        raise HTTPException(422, "Layout kind must be creation, activation or description.")
    try:
        parsed = json.loads(layout)
    except Exception as exc:
        raise HTTPException(422, f"Layout mapping is not valid JSON: {type(exc).__name__}") from exc
    ok, result = store.save_layout(kind=kind, layout=parsed,
                                   workbook=raw, filename=workbook.filename or "template.xlsx",
                                   note=note)
    if not ok: raise HTTPException(500, str(result))
    return {"saved": True, "kind": kind, "filename": workbook.filename}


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



# ---------- Distributed node network ----------
# One node is this PC's own database and its own signed event log. The four
# inbound routes are for peers only: each one checks the request signature
# before it reads the body. Without node settings every route says which keys
# are missing, and nothing is invented.

MAX_ENVELOPES = 500


def mesh_node() -> "mesh_http.Node":
    try:
        return mesh_http.Node.load()
    except mesh_http.NotConfigured as exc:
        raise HTTPException(409, str(exc)) from exc


def node_peers(node: "mesh_http.Node") -> set[str]:
    return {str(peer["id"]) for peer in node.peers}


async def signed_peer(request: Request, node: "mesh_http.Node"):
    """Check the caller's node signature on the exact bytes we received."""
    raw = await request.body()
    try:
        peer = mesh_http.check_request(
            node.key,
            dict(request.headers),
            request.url.path,
            raw,
            trust=mesh_http.trust_store(node.keys),
        )
    except mesh_http.PeerAuthError as exc:
        raise HTTPException(401, str(exc)) from exc
    if peer != node.node_id and peer not in node_peers(node):
        raise HTTPException(403, f"Node {peer} is not in the peer list of {node.node_id}.")
    return peer, raw


@app.get("/api/mesh/status")
def mesh_status() -> dict[str, Any]:
    try:
        return mesh_node().status()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, f"The node database failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/mesh/append")
def mesh_append(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return mesh_node().append(payload)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"The event was not saved: {type(exc).__name__}: {exc}") from exc


@app.post("/api/mesh/push")
def mesh_push(payload: dict[str, Any]) -> dict[str, Any]:
    peer = payload.get("peer")
    relay = payload.get("relay")
    try:
        return mesh_node().push(str(peer) if peer else None, str(relay) if relay else None)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"The push failed: {type(exc).__name__}: {exc}") from exc


@app.post("/api/mesh/catch-up")
def mesh_catch_up(payload: dict[str, Any]) -> dict[str, Any]:
    peer = str(payload.get("peer") or "").strip()
    if not peer:
        raise HTTPException(422, "Choose the peer to recover from.")
    try:
        return mesh_node().catch_up(peer)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(504, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"The recovery failed: {type(exc).__name__}: {exc}") from exc


@app.get("/api/mesh/events")
def mesh_events(origin: str | None = None, since_seq: int = 0, limit: int = 200) -> dict[str, Any]:
    node = mesh_node()
    mesh = node.mesh()
    try:
        rows = mesh.events(origin=origin, since_seq=since_seq, limit=max(1, min(limit, 1000)))
        return {"items": rows, "total": mesh.event_count(origin)}
    finally:
        mesh.close()


@app.post("/api/mesh/export")
async def mesh_export(request: Request) -> dict[str, Any]:
    node = mesh_node()
    peer, raw = await signed_peer(request, node)
    try:
        body = json.loads(raw or b"{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(422, "The request body is not JSON.") from exc
    mesh = node.mesh()
    try:
        events = mesh.peer_export(body.get("since") or {}, requester=peer)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    finally:
        mesh.close()
    return {"ok": True, "node": node.node_id, "events": events}


@app.post("/api/mesh/inbound")
async def mesh_inbound(request: Request) -> dict[str, Any]:
    node = mesh_node()
    peer, raw = await signed_peer(request, node)
    try:
        body = json.loads(raw or b"{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(422, "The request body is not JSON.") from exc
    envelopes = body.get("envelopes")
    if not isinstance(envelopes, list) or not envelopes:
        raise HTTPException(422, "No envelopes in this batch.")
    if len(envelopes) > MAX_ENVELOPES:
        raise HTTPException(413, f"Send at most {MAX_ENVELOPES} envelopes per batch.")
    destination = str(body.get("destination") or node.node_id)
    if destination != node.node_id:
        # Relay: forward the same signed envelopes. No new event is written here.
        try:
            result = node.relay(envelopes, destination)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"relayed": True, "destination": destination, "from": peer, **result}
    result = node.receive(envelopes, from_peer=peer)
    return {"relayed": False, **result}



# ---------- ERP: procurement, match, finance, users ----------
# These routes read and write the tables in backend/migrations/003_erp.sql.
# A write needs a signed-in user once at least one account exists. The very
# first account may be created without one, which is how a new node is set up.

from core.erp import ERP as ErpEngine  # noqa: E402


def erp_client() -> ErpEngine:
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        raise HTTPException(503, "No database is set. Open Database and connect Supabase first.")
    if db_config.engine(uri) != "postgres":
        raise HTTPException(422, "Procurement and finance need a PostgreSQL (Supabase) connection string.")
    return ErpEngine(uri)


def erp_call(action, *args, **kwargs):
    """Turn a missing table into a clear 503 and a rule breach into 422."""
    try:
        return action(*args, **kwargs)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        name = type(exc).__name__
        if name in {"UndefinedTable", "UndefinedColumn", "OperationalError"}:
            raise HTTPException(
                503,
                "The ERP tables are not in Supabase yet. Open System health and apply the Stox migration.",
            ) from exc
        raise HTTPException(502, f"The ERP query failed: {name}: {exc}") from exc


def erp_actor(request: Request) -> dict[str, Any] | None:
    token = request.headers.get("x-stox-token", "").strip()
    if not token:
        return None
    try:
        return erp_client().session(token)
    except HTTPException:
        return None


def erp_guard(request: Request, roles: tuple[str, ...] = ("admin", "manager")) -> dict[str, Any]:
    """Writes need a role. Before the first account exists, setup is open."""
    client = erp_client()
    try:
        row = client._one("select count(*) as n from stox_users")
    except Exception as exc:
        raise HTTPException(
            503,
            "The ERP tables are not in Supabase yet. Open System health and apply the Stox migration.",
        ) from exc
    count = int((row or {}).get("n") or 0)
    if count == 0:
        return {"username": "setup", "role": "admin", "display_name": "Setup"}
    actor = erp_actor(request)
    if actor is None:
        raise HTTPException(401, "Sign in to change ERP records.")
    if actor["role"] != "admin" and actor["role"] not in roles:
        raise HTTPException(403, f"The {actor['role']} role is not allowed to do this.")
    return actor


def require_access(request: Request, action: str = "manage", module: str | None = None) -> dict[str, Any]:
    """Check the role and the module list for a write.

    action: 'admin' (system settings), 'manage' (master data), 'write' (records).
    Before the first account exists, setup stays open.
    """
    roles = {"admin": ("admin",), "manage": ("admin", "manager"),
             "write": ("admin", "manager", "cashier")}.get(action, ("admin", "manager"))
    actor = erp_guard(request, roles)
    role = str(actor.get("role") or "admin")
    if not access.can_write(role, action):
        raise HTTPException(403, f"The {role} role cannot do this.")
    if module and str(actor.get("username")) != "setup":
        allowed = actor.get("modules") or access.modules_for(role)
        if module not in allowed:
            raise HTTPException(403, f"Your account does not include the {module} module.")
    return actor


def _setup_cloud_check(uri: str) -> tuple[bool, str]:
    if not uri:
        return False, "Add the cloud connection string first."
    if db_config.engine(uri) != "postgres":
        return False, "The cloud database must be a PostgreSQL (Supabase) connection string."
    try:
        store = PgStore(uri, timeout=10)
        ok, detail = store.check()
        return bool(ok), str(detail or "")
    except Exception as exc:
        return False, f"{type(exc).__name__}: {exc}"


def _setup_database() -> dict[str, Any]:
    """Look at the current database: connected, tables built, users present."""
    uri = active_uri()
    state: dict[str, Any] = {"connected": False, "has_users": False, "has_admin": False,
                             "detail": ""}
    if not uri:
        state["detail"] = "No database is connected yet."
        return state
    try:
        client = ErpEngine(uri)
        row = client._one("select count(*) as n from stox_users")
        state["has_users"] = int((row or {}).get("n") or 0) > 0
        if state["has_users"]:
            admins = client._one(
                "select count(*) as n from stox_users where role = 'admin' and active = 1")
            state["has_admin"] = int((admins or {}).get("n") or 0) > 0
        state["connected"] = True
    except Exception as exc:
        name = type(exc).__name__
        if name in {"UndefinedTable", "UndefinedColumn"}:
            state["detail"] = "The ERP tables are not built yet. Finish setup to build them."
        elif uri == str(db_config.load().get("local_uri") or ""):
            state["detail"] = "The local database is not connected. Finish setup to start it."
        else:
            state["detail"] = f"The database did not answer: {name}: {exc}"
    return state


@app.get("/api/setup")
def setup_state() -> dict[str, Any]:
    """First-run state for the app gate: wizard, sign-in or workspace."""
    config = db_config.load()
    db = _setup_database()
    features = config.get("features")
    complete = bool(config.get("setup_complete")) and db["has_users"] and db["has_admin"]
    return {
        "complete": complete,
        "company": config.get("company") or "",
        "mode": config.get("mode") or "offline",
        "uri": config.get("uri") or "",
        "database": config.get("database") or "stockadj",
        "local": local_db.status(),
        "connected": db["connected"],
        "has_users": db["has_users"],
        "has_admin": db["has_admin"],
        "detail": db["detail"],
        "features": features if isinstance(features, list) else list(access.ALL_MODULES),
        "catalog": access.catalog(),
        "roles": access.role_defaults(),
        "role_labels": access.ROLE_LABELS,
        "version": "2.0.0",
    }


@app.post("/api/setup/test")
def setup_test(payload: dict[str, Any]) -> dict[str, Any]:
    """Test the database choice from the setup wizard."""
    mode = str(payload.get("mode") or "local").strip().lower()
    if mode == "local":
        detail = ""
        if not local_db.running():
            _, detail = local_db.start()
        local = local_db.status()
        if local.get("running"):
            return {"ok": True, "detail": f"{local.get('detail')} Local mode works offline.",
                    "local": local}
        return {"ok": False, "local": local,
                "detail": f"{local.get('detail')} {detail}".strip()}
    ok, detail = _setup_cloud_check(str(payload.get("uri") or "").strip())
    return {"ok": ok, "detail": detail or "Connected.", "local": local_db.status()}


@app.post("/api/setup/complete")
def setup_complete(payload: dict[str, Any]) -> dict[str, Any]:
    """Save the first-run choices: database, features and the master account."""
    config = db_config.load()
    company = str(payload.get("company") or "").strip()[:120] or "My Company"
    mode = str(payload.get("mode") or "local").strip().lower()
    if mode not in ("local", "cloud"):
        raise HTTPException(422, "Choose Local or Cloud for the database.")
    features = access.parse_modules(payload.get("features"))
    if not features:
        raise HTTPException(422, "Choose at least one feature to switch on.")
    admin = payload.get("admin") if isinstance(payload.get("admin"), dict) else {}
    username = str(admin.get("username") or "").strip().lower()
    password = str(admin.get("password") or "")
    display = str(admin.get("display_name") or "").strip()[:120] or "Administrator"
    if not re.fullmatch(r"[a-z0-9._-]{3,80}", username):
        raise HTTPException(422, "The master username needs 3-80 letters, numbers, dot, dash or underscore.")
    if len(password) < 8:
        raise HTTPException(422, "The master password needs at least 8 characters.")
    cloud_uri = str(payload.get("uri") or "").strip() if mode == "cloud" else str(config.get("uri") or "")
    if mode == "cloud":
        ok, detail = _setup_cloud_check(cloud_uri)
        if not ok:
            raise HTTPException(422, f"The cloud database did not answer: {detail}")
    # Save the choice first, so the migration and the admin account use it.
    db_config.save({"mode": "cloud" if mode == "cloud" else "offline", "uri": cloud_uri,
                    "database": str(config.get("database") or "stockadj"),
                    "company": company, "features": features, "setup_complete": False})
    if not local_db.running() and mode == "local":
        local_db.start()
    targets: list[tuple[str, str]] = []
    local_uri = str(config.get("local_uri") or "")
    if local_uri and db_config.engine(local_uri) == "postgres" and local_db.running():
        targets.append(("local", local_uri))
    if mode == "cloud" and cloud_uri:
        targets.append(("cloud", cloud_uri))
    if not targets:
        raise HTTPException(
            503,
            "Local PostgreSQL is not running on this PC. Choose Cloud, or start the local database first.",
        )
    for name, uri in targets:
        try:
            result = migrate.apply(uri, timeout=30)
        except Exception as exc:
            raise HTTPException(422, f"Could not build the {name} tables: {type(exc).__name__}: {exc}") from exc
        if not result.get("ok"):
            raise HTTPException(422, f"Could not build the {name} tables: {result.get('detail')}")
    primary_uri = targets[0][1]
    client = ErpEngine(primary_uri)
    try:
        existing = client._one("select id from stox_users where username = ?", (username,))
        if existing:
            erp_call(client.set_user, existing["id"], {
                "role": "admin", "active": True, "password": password,
                "display_name": display, "modules": None}, "setup")
            created = "updated"
        else:
            forced_id = None
            # Keep the same row id as a cloud account with this name, so sync
            # updates the cloud row instead of breaking on the unique username.
            for _, uri in targets[1:]:
                try:
                    row = ErpEngine(uri)._one("select id from stox_users where username = ?", (username,))
                    if row:
                        forced_id = row["id"]
                        break
                except Exception:
                    continue
            erp_call(client.create_user, {"username": username, "password": password,
                                          "display_name": display, "role": "admin"},
                     "setup", forced_id)
            created = "created"
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Could not save the master account: {type(exc).__name__}: {exc}") from exc
    db_config.save({"company": company, "features": features, "setup_complete": True})
    sync_worker.wake()
    session = erp_call(client.login, username, password)
    session["ok"] = True
    session["created"] = created
    session["company"] = company
    session["features"] = features
    session["targets"] = [name for name, _ in targets]
    return session


def mesh_note(entity: str, entity_id: str, event_type: str, payload: dict[str, Any],
              document_id: str | None = None, document_version: int | None = 1) -> None:
    """Copy an approved fact into the node event log when this PC is a node.

    A node that is not configured sends nothing. This never blocks the ERP
    write: the local row is already committed before this runs.
    """
    try:
        node = mesh_http.Node.load()
        node.append({
            "entity": entity,
            "entity_id": entity_id,
            "event_type": event_type,
            "payload": payload,
            "document_id": document_id or entity_id,
            "document_version": document_version,
        })
    except Exception:
        return


def _actor_name(actor: dict[str, Any] | None) -> str | None:
    return None if actor is None else str(actor.get("username") or "setup")


@app.get("/api/erp/status")
def erp_status() -> dict[str, Any]:
    return erp_call(erp_client().status)


@app.get("/api/erp/suppliers")
def erp_suppliers(q: str = "") -> dict[str, Any]:
    rows = erp_call(erp_client().suppliers, q)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/erp/suppliers")
def erp_save_supplier(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(erp_client().save_supplier, payload, _actor_name(actor))


@app.get("/api/erp/orders")
def erp_orders(status: str = "", q: str = "") -> dict[str, Any]:
    return erp_call(erp_client().orders, status, q)


@app.post("/api/erp/orders")
def erp_create_order(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(erp_client().create_order, payload, _actor_name(actor))


@app.get("/api/erp/orders/{po_id}")
def erp_order(po_id: str) -> dict[str, Any]:
    return erp_call(erp_client().order, po_id)


@app.post("/api/erp/orders/{po_id}/status")
def erp_order_status(po_id: str, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    result = erp_call(erp_client().set_order_status, po_id, payload.get("status"), _actor_name(actor))
    if result.get("status") == "approved":
        mesh_note("purchase_order", po_id, "approved", {
            "po_number": result.get("po_number"),
            "branch_code": result.get("branch_code"),
            "supplier_id": result.get("supplier_id"),
            "total_value": result.get("total_value"),
        }, document_id=result.get("po_number"), document_version=1)
    return result


@app.post("/api/erp/orders/{po_id}/grn")
def erp_create_grn(po_id: str, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    body = {**payload, "po_id": po_id}
    result = erp_call(erp_client().create_grn, body, _actor_name(actor))
    latest = (result.get("grns") or [{}])[-1]
    mesh_note("grn", latest.get("id") or po_id, "received", {
        "grn_number": latest.get("grn_number"),
        "po_id": po_id,
        "branch_code": result.get("branch_code"),
        "supplier_id": result.get("supplier_id"),
    }, document_id=latest.get("grn_number") or po_id, document_version=1)
    return result


@app.post("/api/erp/orders/{po_id}/match")
def erp_match(po_id: str, request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(erp_client().match, po_id, _actor_name(actor))


@app.get("/api/erp/invoices")
def erp_invoices(status: str = "", q: str = "") -> dict[str, Any]:
    return erp_call(erp_client().invoices, status, q)


@app.post("/api/erp/invoices")
def erp_create_invoice(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(erp_client().create_invoice, payload, _actor_name(actor))


@app.get("/api/erp/matches")
def erp_matches(po_id: str = "") -> dict[str, Any]:
    rows = erp_call(erp_client().matches, po_id)
    return {"rows": rows, "total": len(rows)}


@app.get("/api/erp/payments")
def erp_payments() -> dict[str, Any]:
    rows = erp_call(erp_client().payments)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/erp/payments")
def erp_create_payment(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(erp_client().create_payment, payload, _actor_name(actor))


@app.get("/api/erp/ledger")
def erp_ledger() -> dict[str, Any]:
    return erp_call(erp_client().ledger)


@app.get("/api/erp/summary")
def erp_summary() -> dict[str, Any]:
    return erp_call(erp_client().summary)


@app.get("/api/erp/users")
def erp_users() -> dict[str, Any]:
    rows = erp_call(erp_client().users)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/erp/users")
def erp_create_user(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request, ("admin",))
    return erp_call(erp_client().create_user, payload, _actor_name(actor))


@app.patch("/api/erp/users/{user_id}")
def erp_set_user(user_id: str, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request, ("admin",))
    return erp_call(erp_client().set_user, user_id, payload, _actor_name(actor))


@app.post("/api/erp/login")
def erp_login(payload: dict[str, Any]) -> dict[str, Any]:
    return erp_call(erp_client().login, payload.get("username", ""), payload.get("password", ""))


@app.post("/api/erp/logout")
def erp_logout(request: Request) -> dict[str, Any]:
    token = request.headers.get("x-stox-token", "").strip()
    return erp_call(erp_client().logout, token)


@app.get("/api/erp/me")
def erp_me(request: Request) -> dict[str, Any]:
    actor = erp_actor(request)
    if actor is None:
        raise HTTPException(401, "Not signed in.")
    return actor


@app.get("/api/mesh/identity")
def mesh_identity() -> dict[str, Any]:
    """The cluster CA, this node's certificate and every trusted peer certificate."""
    node_id = (os.getenv("STOX_NODE_ID") or "").strip() or None
    folder = node_identity.keys_folder()
    return node_identity.identity_status(folder, node_id)


def identity_guard(request: Request) -> dict[str, Any]:
    """Certificate work needs an administrator once an account exists.

    A node with no ERP tables yet is still being set up, so the first
    certificate may be created there. No business row is touched here.
    """
    try:
        return erp_guard(request, ("admin",))
    except HTTPException as exc:
        if exc.status_code == 503:
            return {"username": "setup", "role": "admin", "display_name": "Setup"}
        raise


@app.post("/api/mesh/identity")
def mesh_identity_write(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Create the CA, issue this node's certificate, or revoke a certificate."""
    actor = identity_guard(request)
    action = str(payload.get("action") or "").strip()
    folder = node_identity.keys_folder()
    try:
        if action == "ca":
            result = node_identity.create_ca(folder)
        elif action == "node":
            node_id = str(payload.get("node_id") or os.getenv("STOX_NODE_ID") or "").strip()
            result = node_identity.issue_node(
                folder, node_id, [str(item) for item in payload.get("hosts") or []]
            )
        elif action == "revoke":
            result = node_identity.revoke(
                folder, str(payload.get("fingerprint") or ""),
                str(payload.get("reason") or ""),
            )
        else:
            raise HTTPException(422, "Action must be ca, node or revoke.")
    except node_identity.IdentityError as exc:
        raise HTTPException(422, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(500, f"The key folder could not be written: {exc}") from exc
    result["actor"] = actor.get("username")
    result["identity"] = node_identity.identity_status(
        folder, (os.getenv("STOX_NODE_ID") or "").strip() or None
    )
    return result


# ---------- ERP: warehouse, chart of accounts, people, production, assets, CRM ----------

from core.ops import Ops as OpsEngine  # noqa: E402


def ops_client() -> OpsEngine:
    config = db_config.load()
    uri = active_uri(config)
    if not uri:
        raise HTTPException(503, "No database is set. Open Database and connect Supabase first.")
    if db_config.engine(uri) != "postgres":
        raise HTTPException(422, "The ERP modules need a PostgreSQL (Supabase) connection string.")
    return OpsEngine(uri)


@app.get("/api/ops/status")
def ops_status() -> dict[str, Any]:
    return erp_call(ops_client().status)


@app.get("/api/ops/bins")
def ops_bins(branch: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().bins, branch)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/bins")
def ops_save_bin(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().save_bin, payload, _actor_name(actor))


@app.get("/api/ops/bin-stock")
def ops_bin_stock(branch: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().bin_stock, branch)
    return {"rows": rows, "total": len(rows)}


@app.get("/api/ops/receipts")
def ops_receipts(branch: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().receipts, branch)
    return {"rows": rows, "total": len(rows)}


@app.get("/api/ops/putaway")
def ops_putaway(branch: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().putaway, branch)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/putaway")
def ops_put_away(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    result = erp_call(ops_client().put_away, payload, _actor_name(actor))
    mesh_note("putaway", str(payload.get("grn_id") or ""), "put_away",
              {"bin_code": result.get("bin_code"), "qty": result.get("qty")},
              document_id=str(payload.get("grn_id") or ""), document_version=1)
    return result


@app.get("/api/ops/counts")
def ops_counts(branch: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().counts, branch)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/counts")
def ops_create_count(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    result = erp_call(ops_client().create_count, payload, _actor_name(actor))
    mesh_note("stock_count", result.get("id") or "", "posted", {
        "count_number": result.get("count_number"),
        "branch_code": result.get("branch_code"),
        "variance_lines": result.get("variance_lines"),
    }, document_id=result.get("count_number"), document_version=1)
    return result


@app.get("/api/ops/returns")
def ops_returns() -> dict[str, Any]:
    rows = erp_call(ops_client().supplier_returns)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/returns")
def ops_create_return(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    result = erp_call(ops_client().create_supplier_return, payload, _actor_name(actor))
    mesh_note("supplier_return", result.get("id") or "", "returned", {
        "return_number": result.get("return_number"),
        "qty": result.get("qty"),
        "value": result.get("value"),
    }, document_id=result.get("return_number"), document_version=1)
    return result


@app.get("/api/ops/accounts")
def ops_accounts() -> dict[str, Any]:
    rows = erp_call(ops_client().accounts)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/accounts")
def ops_save_account(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().save_account, payload, _actor_name(actor))


@app.get("/api/ops/periods")
def ops_periods() -> dict[str, Any]:
    return erp_call(ops_client().periods)


@app.post("/api/ops/periods")
def ops_lock_period(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().set_period, payload, _actor_name(actor))


@app.get("/api/ops/employees")
def ops_employees(status: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().employees, status)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/employees")
def ops_save_employee(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().save_employee, payload, _actor_name(actor))


@app.get("/api/ops/leave")
def ops_leave(employee_id: str = "", status: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().leave, employee_id, status)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/leave")
def ops_request_leave(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().request_leave, payload, _actor_name(actor))


@app.patch("/api/ops/leave/{leave_id}")
def ops_set_leave(leave_id: str, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().set_leave, leave_id, payload, _actor_name(actor))


@app.get("/api/ops/boms")
def ops_boms() -> dict[str, Any]:
    rows = erp_call(ops_client().boms)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/boms")
def ops_save_bom(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().save_bom, payload, _actor_name(actor))


@app.get("/api/ops/production")
def ops_production_orders(status: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().production_orders, status)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/production")
def ops_create_production(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().create_production_order, payload, _actor_name(actor))


@app.get("/api/ops/production/{order_id}")
def ops_production_order(order_id: str) -> dict[str, Any]:
    return erp_call(ops_client().production, order_id)


@app.post("/api/ops/production/{order_id}/complete")
def ops_complete_production(order_id: str, payload: dict[str, Any],
                             request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    result = erp_call(ops_client().complete_production, order_id, payload, _actor_name(actor))
    mesh_note("production_order", order_id, "produced", {
        "order_number": result.get("order_number"),
        "qty_produced": result.get("qty_produced"),
        "status": result.get("status"),
    }, document_id=result.get("order_number"), document_version=1)
    return result


@app.patch("/api/ops/production/{order_id}")
def ops_set_production(order_id: str, payload: dict[str, Any],
                       request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().set_production_status, order_id, payload,
                    _actor_name(actor))


@app.get("/api/ops/assets")
def ops_assets(branch: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().assets, branch)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/assets")
def ops_save_asset(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().save_asset, payload, _actor_name(actor))


@app.post("/api/ops/assets/depreciate")
def ops_depreciate(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    result = erp_call(ops_client().depreciate, payload, _actor_name(actor))
    mesh_note("depreciation", result.get("period") or "", "posted", {
        "period": result.get("period"), "total": result.get("total"),
        "assets": len(result.get("posted") or []),
    }, document_id=f"DEP-{result.get('period')}", document_version=1)
    return result


@app.get("/api/ops/depreciation")
def ops_depreciation(period: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().depreciation, period)
    return {"rows": rows, "total": len(rows)}


@app.get("/api/ops/customers")
def ops_customers(q: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().customers, q)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/customers")
def ops_save_customer(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().save_customer, payload, _actor_name(actor))


@app.get("/api/ops/activities")
def ops_activities(customer_id: str = "") -> dict[str, Any]:
    rows = erp_call(ops_client().activities, customer_id)
    return {"rows": rows, "total": len(rows)}


@app.post("/api/ops/activities")
def ops_log_activity(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = erp_guard(request)
    return erp_call(ops_client().log_activity, payload, _actor_name(actor))


@app.on_event("startup")
def _start_background() -> None:
    """Start the mesh timer and the local PostgreSQL sync worker."""
    mesh_http.start_scheduler()
    ok, detail = local_db.start()
    if ok:
        config = db_config.load()
        local_uri = str(config.get("local_uri") or "")
        if local_uri and db_config.engine(local_uri) == "postgres":
            try:
                migrate.apply(local_uri)
            except Exception:
                pass
            sync_worker.ensure_local()
        sync_worker.start()
    else:
        print(f"[sync] {detail}", file=sys.stderr)
