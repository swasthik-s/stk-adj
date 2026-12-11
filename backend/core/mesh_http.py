"""
mesh_http.py — the signed HTTP transport for one STOX node.

`mesh.py` decides *what* to replicate. This module moves the signed envelopes
between machines. It has the same two methods as the in-process acceptance
network (`deliver` and `request`), so the engine does not change.

A node is configured from the environment:

  STOX_NODE_ID          unique id, for example OUT-001
  STOX_NODE_KIND        outlet | office | relay
  STOX_NODE_NAME        readable name
  STOX_NODE_DATABASE    sqlite file path, or a postgres:// URI
  STOX_MESH_KEY         the shared cluster key that signs every envelope
  STOX_PEERS            JSON list of {"id","url","role","entities","types"}
  STOX_NODE_URL         this node's own base URL, for display

Every request from one node to another carries three headers:

  x-stox-node       the sending node id
  x-stox-at         the sending time, ISO 8601 UTC
  x-stox-signature  hmac-sha256 of node, path, time and body hash

A receiver refuses a request with a bad signature, an old time stamp or a node
that is not in its peer list. The envelope signature is checked again by
`mesh.receive`, so a relay cannot change the business event on the way.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import migrate
from . import node_identity
from .mesh import SCHEMA_VERSION, SOFTWARE, Mesh, canonical, now, sign

SKEW_SECONDS = 300
TIMEOUT = 8


class NotConfigured(RuntimeError):
    """The node environment is incomplete. The message names every missing key."""

    def __init__(self, missing: list[str]):
        self.missing = missing
        super().__init__(
            "This PC is not a mesh node yet. Set "
            + ", ".join(missing)
            + " in the environment, then restart the local service. "
            "No event can be sent or received until the node has an id, a key and its own database."
        )


class PeerAuthError(RuntimeError):
    """The caller did not prove its node identity."""


# ---- request signing ---------------------------------------------------

def body_hash(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def request_headers(node_id: str, key: str, path: str, body: bytes) -> dict[str, str]:
    at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    signature = sign(
        {"node": node_id, "path": path, "at": at, "body": body_hash(body)}, key
    )
    return {
        "x-stox-node": node_id,
        "x-stox-at": at,
        "x-stox-signature": signature,
        "content-type": "application/json",
    }


def check_request(
    key: str,
    headers: dict[str, str],
    path: str,
    body: bytes,
    now_seconds: float | None = None,
    trust: "node_identity.Trust | None" = None,
) -> str:
    """Return the verified caller node id, or raise PeerAuthError.

    A request that carries a node certificate is checked against the cluster
    CA and the revocation list. A request without one falls back to the shared
    cluster key, so an older node on the same LAN keeps working.
    """
    low = {str(k).lower(): str(v) for k, v in headers.items()}
    if low.get("x-stox-cert"):
        if trust is None or not trust.ready:
            raise PeerAuthError(
                "This node has no cluster CA or no peer certificate, so it cannot "
                "check a per-node certificate request."
            )
        try:
            return node_identity.check_headers(trust, low, path, body, now_seconds)
        except node_identity.IdentityError as exc:
            raise PeerAuthError(str(exc)) from exc
    node_id = low.get("x-stox-node", "")
    at = low.get("x-stox-at", "")
    given = low.get("x-stox-signature", "")
    if not node_id or not at or not given:
        raise PeerAuthError("The request has no node identity.")
    try:
        stamp = datetime.fromisoformat(at.replace("Z", "+00:00")).timestamp()
    except ValueError as exc:
        raise PeerAuthError("The request time is not valid.") from exc
    current = now_seconds if now_seconds is not None else datetime.now(timezone.utc).timestamp()
    if abs(current - stamp) > SKEW_SECONDS:
        raise PeerAuthError("The request time is outside the 5 minute window.")
    expected = sign({"node": node_id, "path": path, "at": at, "body": body_hash(body)}, key)
    if not hmac.compare_digest(given, expected):
        raise PeerAuthError("The request signature is not valid.")
    return node_id


def trust_store(folder: str | None = None) -> "node_identity.Trust":
    """The CA and peer certificates this node can check."""
    return node_identity.trust(node_identity.keys_folder(folder))


def mask_database(database: str) -> str:
    if "://" not in database:
        return database
    head, tail = database.split("://", 1)
    if "@" not in tail:
        return database
    credentials, host = tail.split("@", 1)
    return f"{head}://{credentials.split(':', 1)[0]}:***@{host}"


# ---- configuration -----------------------------------------------------

@dataclass
class Node:
    node_id: str
    kind: str
    name: str
    key: str
    database: str
    peers: list[dict[str, Any]] = field(default_factory=list)
    url: str | None = None
    keys: str | None = None
    tls: bool = False

    @classmethod
    def load(cls, env: dict[str, str] | None = None) -> "Node":
        values = os.environ if env is None else env
        missing: list[str] = []

        def need(name: str) -> str:
            value = (values.get(name) or "").strip()
            if not value:
                missing.append(name)
            return value

        node_id = need("STOX_NODE_ID")
        key = need("STOX_MESH_KEY")
        database = need("STOX_NODE_DATABASE")
        peers: list[dict[str, Any]] = []
        raw = (values.get("STOX_PEERS") or "").strip()
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    peers = [
                        item for item in parsed
                        if isinstance(item, dict) and item.get("id") and item.get("url")
                    ]
            except json.JSONDecodeError as exc:
                raise NotConfigured(["STOX_PEERS (not valid JSON)"]) from exc
        if missing:
            raise NotConfigured(missing)
        return cls(
            node_id=node_id,
            kind=(values.get("STOX_NODE_KIND") or "outlet").strip(),
            name=(values.get("STOX_NODE_NAME") or node_id).strip(),
            key=key,
            database=database,
            peers=peers,
            url=(values.get("STOX_NODE_URL") or "").strip() or None,
            keys=(values.get("STOX_KEYS") or "").strip() or None,
            tls=node_identity.tls_enabled(),
        )

    # ---- database -----------------------------------------------------
    def mesh(self) -> Mesh:
        mesh = Mesh(self.node_id, self.kind, self.name, self.database, self.key)
        for peer in self.peers:
            mesh.add_peer(
                str(peer["id"]),
                role=str(peer.get("role") or "outlet"),
                entities=peer.get("entities"),
                types=peer.get("types"),
                outbound=bool(peer.get("outbound", True)),
            )
        return mesh

    def url_of(self, peer_id: str) -> str | None:
        for peer in self.peers:
            if str(peer["id"]) == peer_id:
                return str(peer["url"]).rstrip("/")
        return None

    def scheme(self) -> str:
        from urllib.parse import urlparse

        schemes = {urlparse(str(peer.get("url") or "")).scheme for peer in self.peers}
        schemes.discard("")
        if "http" in schemes and "https" in schemes:
            return "mixed"
        if schemes == {"https"}:
            return "https"
        if schemes == {"http"}:
            return "http"
        return "none"

    def transport(self) -> "HttpTransport":
        return HttpTransport(self)

    def identity(self) -> dict[str, Any]:
        """This node's certificate, the CA and every trusted peer certificate."""
        return node_identity.identity_status(
            node_identity.keys_folder(self.keys), self.node_id
        )

    def tls_context(self):
        from urllib.parse import urlparse

        schemes = {urlparse(str(peer.get("url") or "")).scheme for peer in self.peers}
        if not self.tls and not schemes.intersection({"https"}):
            return None
        return node_identity.client_context(node_identity.keys_folder(self.keys))

    # ---- operations ---------------------------------------------------
    def status(self) -> dict[str, Any]:
        mesh = self.mesh()
        try:
            events = mesh.events(limit=1)
            outbox = mesh.outbox_status()
            pending = sum(int(row["n"]) for row in outbox if row["state"] == "pending")
            freshness = [
                {
                    "origin_node": row["origin_node"],
                    "events": int(row["n"]),
                    "last_event": row["last_event"],
                    "last_received": row["last_received"],
                }
                for row in mesh.db.rows(
                    "select origin_node, count(*) as n, max(occurred_at) as last_event, "
                    "max(received_at) as last_received from mesh_events group by origin_node "
                    "order by origin_node"
                )
            ]
            return {
                "configured": True,
                "software": {"software": SOFTWARE, "schema": SCHEMA_VERSION},
                "node": mesh.node(),
                "database": mask_database(self.database),
                "url": self.url,
                "peers": [
                    {**peer, "url": self.url_of(str(peer["peer_id"]))}
                    for peer in mesh.peers()
                ],
                "outbox": outbox,
                "pending": pending,
                "events": {
                    "total": mesh.event_count(),
                    "by_origin": mesh.report()["by_origin"],
                },
                "freshness": freshness,
                "identity": self.identity(),
                "tls": {"required": self.tls, "scheme": self.scheme()},
                "conflicts": mesh.conflicts(),
                "rejects": mesh.db.rows(
                    "select event_id, peer_id, reason, seen_at from mesh_rejects "
                    "order by seen_at desc limit 20"
                ),
                "latest_event": events[0] if events else None,
            }
        finally:
            mesh.close()

    def append(self, payload: dict[str, Any]) -> dict[str, Any]:
        entity = str(payload.get("entity") or "").strip()
        event_type = str(payload.get("event_type") or "").strip()
        entity_id = str(payload.get("entity_id") or "").strip()
        if not entity or not event_type or not entity_id:
            raise ValueError("entity, entity_id and event_type are required.")
        mesh = self.mesh()
        try:
            env = mesh.append(
                entity=entity,
                entity_id=entity_id,
                event_type=event_type,
                payload=payload.get("payload") or {},
                document_id=payload.get("document_id"),
                document_version=payload.get("document_version"),
            )
        finally:
            mesh.close()
        return {"ok": True, "event_id": env["event_id"], "origin_seq": env["origin_seq"]}

    def push(self, peer_id: str | None = None, relay: str | None = None) -> dict[str, Any]:
        mesh = self.mesh()
        try:
            transport = self.transport()
            if peer_id:
                if not self.url_of(peer_id):
                    raise ValueError(f"{peer_id} has no URL in STOX_PEERS.")
                if relay and not self.url_of(relay):
                    raise ValueError(f"Relay {relay} has no URL in STOX_PEERS.")
                result = {peer_id: mesh.push(peer_id, transport, relay=relay)}
            else:
                result = mesh.push_all(transport)
        finally:
            mesh.close()
        acked = sum(int(item.get("acked", 0)) for item in result.values())
        failed = [key for key, item in result.items() if not item.get("ok")]
        return {"ok": not failed, "peers": result, "acked": acked, "failed": failed}

    def catch_up(self, peer_id: str) -> dict[str, Any]:
        if not self.url_of(peer_id):
            raise ValueError(f"{peer_id} has no URL in STOX_PEERS.")
        mesh = self.mesh()
        try:
            result = mesh.catch_up(peer_id, self.transport())
        finally:
            mesh.close()
        return result

    def receive(self, envelopes: list[dict[str, Any]], from_peer: str) -> dict[str, Any]:
        mesh = self.mesh()
        try:
            results = [mesh.receive(env, from_peer=from_peer) for env in envelopes]
        finally:
            mesh.close()
        return {
            "results": results,
            "acked": [row["event_id"] for row in results if row.get("acked")],
        }

    def relay(
        self, envelopes: list[dict[str, Any]], destination: str
    ) -> dict[str, Any]:
        if not self.url_of(destination):
            raise ValueError(f"{destination} is not a peer of this relay.")
        return self.transport().deliver(self.node_id, destination, envelopes)


class HttpTransport:
    """Move signed envelopes over HTTPS (or HTTP on a trusted LAN)."""

    def __init__(self, node: Node):
        self.node = node

    def _post(self, base: str, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        body = canonical(payload)
        headers: dict[str, str] | None = None
        try:
            headers = node_identity.sign_headers(
                node_identity.keys_folder(self.node.keys), self.node.node_id, path, body
            )
        except node_identity.IdentityError:
            # No per-node key yet: the shared cluster key still signs the request.
            headers = request_headers(self.node.node_id, self.node.key, path, body)
        url = base.rstrip("/") + path
        context = None
        if url.startswith("https://"):
            context = self.node.tls_context()
        elif self.node.tls:
            raise urllib.error.URLError(
                "STOX_TLS is on, but this peer has an http:// URL. Use https:// for every peer."
            )
        request = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(request, timeout=TIMEOUT, context=context) as response:
            return json.loads(response.read().decode("utf-8"))

    def deliver(
        self,
        src: str,
        dst: str,
        envs: list[dict[str, Any]],
        relay: str | None = None,
    ) -> dict[str, Any]:
        recipient = relay or dst
        base = self.node.url_of(recipient)
        if not base:
            return {"ok": False, "acked": [], "detail": f"{recipient} has no URL"}
        body: dict[str, Any] = {"envelopes": envs, "destination": dst}
        if relay:
            body["via"] = relay
        try:
            result = self._post(base, "/api/mesh/inbound", body)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            return {"ok": False, "acked": [], "detail": f"{recipient}: {exc}"}
        except json.JSONDecodeError:
            return {"ok": False, "acked": [], "detail": f"{recipient} sent a bad reply"}
        acked = list(result.get("acked") or [])
        statuses = sorted({str(row.get("status")) for row in result.get("results") or []})
        return {"ok": True, "acked": acked, "detail": ",".join(statuses)}

    def request(self, src: str, dst: str, method: str, **kwargs: Any) -> Any:
        base = self.node.url_of(dst)
        if not base:
            raise ConnectionError(f"{dst} has no URL in STOX_PEERS")
        if method != "peer_export":
            raise ValueError(f"Unknown mesh method: {method}")
        return self._post(base, "/api/mesh/export", dict(kwargs))


# ---- node database migration ------------------------------------------

def apply_node(database: str) -> dict[str, Any]:
    """Apply the additive migrations to one node database, SQLite or PostgreSQL."""
    if database.startswith(("postgres://", "postgresql://")):
        return migrate.apply(database)
    folder = Path(migrate.MIGRATIONS)
    applied: list[str] = []
    skipped: list[str] = []
    connection = sqlite3.connect(database)
    try:
        connection.execute(
            "create table if not exists stox_migrations (version text primary key, "
            "checksum text not null, applied_at text not null)"
        )
        done = {
            row[0]: row[1]
            for row in connection.execute("select version, checksum from stox_migrations")
        }
        for path in sorted(folder.glob("*.sql")) if folder.is_dir() else []:
            sql = path.read_text("utf-8")
            checksum = hashlib.sha256(sql.encode("utf-8")).hexdigest()[:16]
            if done.get(path.stem) == checksum:
                skipped.append(path.stem)
                continue
            connection.executescript(sql)
            connection.execute(
                "insert into stox_migrations (version, checksum, applied_at) values (?, ?, ?) "
                "on conflict (version) do update set checksum = excluded.checksum, "
                "applied_at = excluded.applied_at",
                (path.stem, checksum, now()),
            )
            connection.commit()
            applied.append(path.stem)
    finally:
        connection.close()
    return {
        "ok": True,
        "applied": applied,
        "skipped": skipped,
        "detail": f"Applied {len(applied)} migration(s)." if applied else "The node database is up to date.",
    }


# ---- automatic sync ----------------------------------------------------
# A node can run its own timer. It is off unless STOX_SYNC_SECONDS is set,
# so tests and a laptop stay quiet unless the operator asks for it.

_sync_thread: threading.Thread | None = None


def sync_once() -> dict[str, Any]:
    """Send what is pending, then recover what each peer already has."""
    node = Node.load()
    pushed = node.push()
    recovered: dict[str, Any] = {}
    for peer in node.peers:
        peer_id = str(peer["id"])
        try:
            recovered[peer_id] = node.catch_up(peer_id)
        except Exception as exc:  # noqa: BLE001 - one peer must not stop the rest
            recovered[peer_id] = {"ok": False, "detail": f"{type(exc).__name__}: {exc}"}
    return {"ok": True, "at": now(), "pushed": pushed, "recovered": recovered}


def start_scheduler() -> threading.Thread | None:
    """Start one background timer when STOX_SYNC_SECONDS > 0."""
    global _sync_thread
    if _sync_thread is not None and _sync_thread.is_alive():
        return _sync_thread
    try:
        seconds = int(os.getenv("STOX_SYNC_SECONDS", "0") or 0)
    except ValueError:
        seconds = 0
    if seconds <= 0:
        return None
    try:
        Node.load()
    except NotConfigured:
        return None

    def loop() -> None:
        while True:
            time.sleep(seconds)
            try:
                result = sync_once()
                print("stox mesh sync", result.get("at"), flush=True)
            except Exception as exc:  # noqa: BLE001 - the timer must keep going
                print("stox mesh sync failed:", type(exc).__name__, exc, flush=True)

    _sync_thread = threading.Thread(target=loop, name="stox-mesh-sync", daemon=True)
    _sync_thread.start()
    return _sync_thread
