"""HTTP contract tests for the FastAPI service.

The workspace is intentionally unauthenticated, so no PIN/session setup is
required. Tests that need OCR or MongoDB skip when those services are absent.
"""
from fastapi.testclient import TestClient

from backend.index import app

client = TestClient(app)


def test_health_is_public():
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["service"] == "stk-adj-api"


def test_pdf_rejects_wrong_extension():
    response = client.post("/api/converters/pdf", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415


def test_master_audit_rejects_wrong_extension():
    response = client.post("/api/audit/master", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415


def test_pdf_rejects_empty_file():
    response = client.post(
        "/api/converters/pdf",
        files={"file": ("empty.pdf", b"", "application/pdf")},
    )
    assert response.status_code == 400


def test_layout_scan_rejects_wrong_extension():
    response = client.post("/api/layouts/scan", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415


def test_pdf_result_requires_a_known_token():
    response = client.get("/api/converters/pdf/result/unknown-token")
    assert response.status_code == 404


def test_text_analyze_builds_a_grid():
    response = client.post(
        "/api/converters/text/analyze",
        json={"text": "BARCODE\tQTY\n123\t4\n456\t7", "mode": "Only Table"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["columns"] == ["BARCODE", "QTY"]
    assert len(body["rows"]) == 2


def test_text_analyze_rejects_empty_text():
    response = client.post("/api/converters/text/analyze", json={"text": "   "})
    assert response.status_code == 400


def test_image_export_single_formats():
    payload = {
        "columns": ["Item", "Qty"],
        "rows": [{"Item": "Soap", "Qty": "2"}],
        "filename": "clip",
        "raw_text": "Item\tQty",
    }
    csv = client.post("/api/converters/image/export", json={**payload, "format": "csv"})
    assert csv.status_code == 200
    assert csv.headers["content-type"].startswith("text/csv")
    xlsx = client.post("/api/converters/image/export", json={**payload, "format": "xlsx"})
    assert xlsx.status_code == 200
    assert xlsx.content[:2] == b"PK"
    bad = client.post("/api/converters/image/export", json={**payload, "format": "pdf"})
    assert bad.status_code == 422


def test_catalogue_parse_keeps_leading_zeros():
    content = b"Item Barcode,Item Name,Cost,Price\n0012345,Soap,2.50,4.00\n987,Salmon,5,7\n"
    response = client.post("/api/catalogue/parse", files={"file": ("master.csv", content, "text/csv")})
    assert response.status_code == 200
    body = response.json()
    assert body["headers"][0] == "Item Barcode"
    assert body["rows"][0]["Item Barcode"] == "0012345"
    assert body["rowCount"] == 2


def test_catalogue_parse_rejects_wrong_extension():
    response = client.post("/api/catalogue/parse", files={"file": ("master.pdf", b"%PDF", "application/pdf")})
    assert response.status_code == 415


def test_catalogue_workbook_export():
    response = client.post(
        "/api/catalogue/workbook",
        json={"columns": ["Item", "Qty"], "rows": [["Soap", 2]], "filename": "test"},
    )
    assert response.status_code == 200
    assert response.content[:2] == b"PK"


def test_catalogue_image_needs_a_query():
    response = client.get("/api/catalogue/image")
    assert response.status_code == 400


def test_blob_routes_are_removed():
    response = client.post("/api/audit/master/blob", json={"pathname": "stk-adj/uploads/sample.csv"})
    assert response.status_code == 404


def test_settings_requires_mongodb():
    response = client.get("/api/settings")
    assert response.status_code in {200, 503}
