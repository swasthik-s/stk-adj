"""Tests for the signed HTTP transport between STOX nodes.

These tests cover the layer that decides whether a request may be read at all:
the request signature, the time window and the node settings. They do not need
a running server and they never touch a real node database.
"""

from datetime import datetime, timedelta, timezone

import pytest

from backend.core import mesh_http

KEY = "cluster-key-for-tests"
PATH = "/api/mesh/inbound"
BODY = b'{"envelopes":[],"destination":"B"}'


def test_a_signed_request_names_its_node():
    headers = mesh_http.request_headers("A", KEY, PATH, BODY)
    assert mesh_http.check_request(KEY, headers, PATH, BODY) == "A"


def test_a_changed_body_is_refused():
    headers = mesh_http.request_headers("A", KEY, PATH, BODY)
    with pytest.raises(mesh_http.PeerAuthError):
        mesh_http.check_request(KEY, headers, PATH, b'{"envelopes":[],"destination":"C"}')


def test_another_path_is_refused():
    headers = mesh_http.request_headers("A", KEY, PATH, BODY)
    with pytest.raises(mesh_http.PeerAuthError):
        mesh_http.check_request(KEY, headers, "/api/mesh/export", BODY)


def test_the_wrong_cluster_key_is_refused():
    headers = mesh_http.request_headers("A", KEY, PATH, BODY)
    with pytest.raises(mesh_http.PeerAuthError):
        mesh_http.check_request("other-key", headers, PATH, BODY)


def test_an_old_request_is_refused():
    at = datetime.now(timezone.utc) - timedelta(minutes=30)
    headers = mesh_http.request_headers("A", KEY, PATH, BODY)
    headers["x-stox-at"] = at.isoformat(timespec="seconds")
    with pytest.raises(mesh_http.PeerAuthError):
        mesh_http.check_request(KEY, headers, PATH, BODY)


def test_a_request_without_headers_is_refused():
    with pytest.raises(mesh_http.PeerAuthError):
        mesh_http.check_request(KEY, {}, PATH, BODY)


def test_a_node_needs_an_id_a_key_and_a_database():
    with pytest.raises(mesh_http.NotConfigured) as caught:
        mesh_http.Node.load({})
    assert caught.value.missing == ["STOX_NODE_ID", "STOX_MESH_KEY", "STOX_NODE_DATABASE"]
    assert "STOX_NODE_DATABASE" in str(caught.value)


def test_a_node_reads_its_peers_from_json():
    node = mesh_http.Node.load(
        {
            "STOX_NODE_ID": "A",
            "STOX_NODE_KIND": "outlet",
            "STOX_NODE_NAME": "Outlet A",
            "STOX_MESH_KEY": KEY,
            "STOX_NODE_DATABASE": ":memory:",
            "STOX_PEERS": '[{"id":"B","url":"http://127.0.0.1:8102/"}]',
        }
    )
    assert node.url_of("B") == "http://127.0.0.1:8102"
    assert node.url_of("C") is None
    assert node.kind == "outlet"


def test_a_bad_peer_list_says_so():
    with pytest.raises(mesh_http.NotConfigured):
        mesh_http.Node.load(
            {
                "STOX_NODE_ID": "A",
                "STOX_MESH_KEY": KEY,
                "STOX_NODE_DATABASE": ":memory:",
                "STOX_PEERS": "not json",
            }
        )


def test_the_database_address_hides_the_password():
    masked = mesh_http.mask_database("postgresql://user:secret@db:5432/postgres")
    assert "secret" not in masked
    assert masked == "postgresql://user:***@db:5432/postgres"
