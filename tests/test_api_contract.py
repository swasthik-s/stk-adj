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


def test_blob_upload_rejects_path_traversal():
    response = client.post("/api/audit/master/blob", json={"pathname": "../secret.csv"})
    assert response.status_code == 400


def test_blob_upload_requires_allowed_extension():
    response = client.post("/api/audit/master/blob", json={"pathname": "stk-adj/uploads/sample.txt"})
    assert response.status_code == 415


def test_settings_requires_mongodb():
    response = client.get("/api/settings")
    assert response.status_code in {200, 503}
