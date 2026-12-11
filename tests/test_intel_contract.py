"""Contract tests for the inventory intelligence routes.

The database may be offline in CI, so these tests only check the contract:
the verified type list, the paging parameters and the error for an unknown
report kind. They never assert on row counts.
"""

from fastapi.testclient import TestClient

from backend.index import app

client = TestClient(app)

VERIFIED = {
    "GRN",
    "SALES",
    "SALES_RETURN",
    "PURCHASE_RETURN",
    "TRANSFER_IN",
    "TRANSFER_OUT",
    "ADJUSTMENT_POS",
    "ADJUSTMENT_NEG",
    "DAMAGE",
}


def test_verified_types_are_the_reconciliation_types():
    response = client.get("/api/intel/verified-types")
    assert response.status_code == 200
    assert set(response.json()["types"]) == VERIFIED


def test_unknown_report_is_rejected():
    response = client.get("/api/intel/report", params={"kind": "not-a-report"})
    assert response.status_code in (422, 503)


def test_reconciliation_without_a_branch_returns_an_empty_page():
    response = client.get("/api/intel/reconciliation")
    assert response.status_code in (200, 503)
    if response.status_code == 200:
        body = response.json()
        assert body["total"] == 0
        assert body["rows"] == []
        assert body["summary"]["lines"] == 0


def test_items_paging_parameters_are_accepted():
    response = client.get("/api/intel/items", params={"page": 2, "size": 5})
    assert response.status_code in (200, 503)
    if response.status_code == 200:
        body = response.json()
        assert body["page"] == 2
        assert body["size"] == 5
        assert isinstance(body["items"], list)
