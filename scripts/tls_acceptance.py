"""
tls_acceptance.py — prove the per-node certificate and TLS rules.

It creates a real cluster CA and two real node certificates in a temporary
folder, signs real request bodies, and makes a real TLS connection to a local
HTTPS server. No mock.

    .venv/Scripts/python.exe scripts/tls_acceptance.py
"""

from __future__ import annotations

import json
import ssl
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.core import mesh_http, node_identity  # noqa: E402

PASS = 0
FAIL = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global PASS, FAIL
    if condition:
        PASS += 1
        print(f"ok   {name}")
    else:
        FAIL += 1
        print(f"FAIL {name} {detail}")


def expect_identity_error(name: str, action, contains: str = "") -> None:
    try:
        action()
    except node_identity.IdentityError as exc:
        check(name, contains.lower() in str(exc).lower(), f"({exc})")
    except Exception as exc:  # noqa: BLE001
        check(name, False, f"({type(exc).__name__}: {exc})")
    else:
        check(name, False, "(no error raised)")


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802 - the HTTP server contract
        body = b'{"ok":true}'
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args) -> None:  # noqa: D401 - keep the test quiet
        return


def main() -> int:
    folder = Path(tempfile.mkdtemp(prefix="stox-tls-"))
    moved = node_identity.create_ca(folder)
    check("the CA is written", Path(moved["ca"]).exists(), moved["ca"])
    check("the CA has a fingerprint", len(moved["fingerprint"]) == 64)
    expect_identity_error("a second CA never replaces the first",
                          lambda: node_identity.create_ca(folder), "already exists")

    node_a = node_identity.issue_node(folder, "OUT-001")
    node_b = node_identity.issue_node(folder, "OUT-002")
    check("node A certificate is created", Path(node_a["cert"]).exists())
    check("node A has its own key", Path(node_a["key"]).exists())
    check("two nodes have two certificates",
          node_a["fingerprint"] != node_b["fingerprint"])
    expect_identity_error("a node certificate is issued only once",
                          lambda: node_identity.issue_node(folder, "OUT-001"),
                          "already has a certificate")
    public_pem = Path(node_a["cert"]).read_text("utf-8")
    check("a certificate carries the node name", "OUT-001" in
          node_identity.load_certificate(Path(node_a["cert"])).subject.rfc4514_string())
    check("no private key is written into the certificate", "PRIVATE KEY" not in public_pem)

    store = node_identity.trust(folder)
    check("the trust store holds the CA", store.ca is not None)
    check("the trust store holds both nodes", len(store.peers) == 2, str(len(store.peers)))
    check("the certificate is signed by the CA",
          node_identity.verify_certificate(store, node_identity.load_certificate(Path(node_a["cert"]))))

    # ---- signed peer requests ----
    body = b'{"envelopes":[],"destination":"OUT-002"}'
    path = "/api/mesh/inbound"
    headers = node_identity.sign_headers(folder, "OUT-001", path, body)
    check("the request names the node", headers["x-stox-node"] == "OUT-001")
    check("the request carries the certificate fingerprint",
          headers["x-stox-cert"] == node_a["fingerprint"])
    check("the request is signed with the node key",
          headers["x-stox-signature"].startswith("ed25519:"))
    peer = node_identity.check_headers(store, headers, path, body)
    check("a good signature resolves the caller", peer == "OUT-001", peer)
    expect_identity_error("a changed body is refused",
                          lambda: node_identity.check_headers(store, headers, path, body + b" "),
                          "signature is not valid")
    expect_identity_error("a changed path is refused",
                          lambda: node_identity.check_headers(store, headers, "/api/mesh/export", body),
                          "signature is not valid")
    expect_identity_error("a replay after five minutes is refused",
                          lambda: node_identity.check_headers(
                              store, headers, path, body, now_seconds=9999999999),
                          "5 minute window")

    # The mesh transport uses the same check.
    check("the mesh accepts the node signature",
          mesh_http.check_request("unused", headers, path, body, trust=store) == "OUT-001")
    refused = False
    try:
        mesh_http.check_request("unused", headers, path, body)
    except mesh_http.PeerAuthError as exc:
        refused = "cannot check" in str(exc).lower()
    check("a certificate without a trust store is refused", refused)

    # A certificate from another CA must not be trusted.
    other = Path(tempfile.mkdtemp(prefix="stox-other-"))
    node_identity.create_ca(other, name="Foreign CA")
    foreign = node_identity.issue_node(other, "OUT-003")
    foreign_headers = node_identity.sign_headers(other, "OUT-003", path, body)
    expect_identity_error("a certificate from another CA is refused",
                          lambda: node_identity.check_headers(store, foreign_headers, path, body),
                          "does not trust")

    # ---- revocation ----
    node_identity.revoke(folder, node_b["fingerprint"], "lost laptop")
    revoked_store = node_identity.trust(folder)
    headers_b = node_identity.sign_headers(folder, "OUT-002", path, body)
    expect_identity_error("a revoked certificate is refused",
                          lambda: node_identity.check_headers(revoked_store, headers_b, path, body),
                          "revoked")
    check("the good certificate still works after a revoke",
          node_identity.check_headers(revoked_store, headers, path, body) == "OUT-001")

    # ---- real TLS ----
    context = node_identity.server_context(node_a["cert"], node_a["key"])
    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        client = node_identity.client_context(folder)
        with urllib.request.urlopen(f"https://localhost:{port}/", context=client,
                                    timeout=10) as response:
            payload = json.loads(response.read())
        check("a TLS request with the cluster CA succeeds", payload.get("ok") is True)

        rejected = False
        try:
            urllib.request.urlopen(f"https://localhost:{port}/",
                                   context=ssl.create_default_context(), timeout=10)
        except (ssl.SSLError, urllib.error.URLError):
            rejected = True
        check("a client that does not know the CA is refused", rejected)
    finally:
        server.shutdown()
        server.server_close()

    # ---- the screen report ----
    report = node_identity.identity_status(folder, "OUT-001")
    check("the report shows the CA", report["ca"] is True)
    check("the report shows every certificate", len(report["nodes"]) == 2,
          str(len(report["nodes"])))
    check("the report marks the revoked certificate",
          sum(1 for row in report["nodes"] if row["revoked"]) == 1)
    check("the report names this node's certificate",
          (report["node"] or {}).get("fingerprint") == node_a["fingerprint"])

    print()
    print(f"{PASS} passed, {FAIL} failed")
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
