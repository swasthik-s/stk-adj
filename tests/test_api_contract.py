from fastapi.testclient import TestClient
from backend.api.index import app

def authenticated_client(monkeypatch):
    monkeypatch.setenv("APP_PIN", "test-pin-1234")
    client = TestClient(app)
    response = client.post("/api/auth/verify", json={"pin": "test-pin-1234"})
    assert response.status_code == 200
    return client

def test_health_is_public():
    response = TestClient(app).get("/api/health")
    assert response.status_code == 200
    assert response.json()["ok"] is True

def test_pdf_rejects_wrong_extension(monkeypatch):
    client = authenticated_client(monkeypatch)
    response = client.post("/api/converters/pdf", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415

def test_master_audit_rejects_wrong_extension(monkeypatch):
    client = authenticated_client(monkeypatch)
    response = client.post("/api/audit/master", files={"file": ("wrong.txt", b"abc", "text/plain")})
    assert response.status_code == 415
