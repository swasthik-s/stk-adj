from fastapi.testclient import TestClient
from api.index import app

client = TestClient(app)

def test_health_reports_service():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert response.json()["service"] == "stk-adj-api"

def test_pdf_rejects_wrong_extension():
    response = client.post("/api/converters/pdf", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415

def test_audit_rejects_wrong_extension():
    response = client.post("/api/audit/master", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415
