"""
mesh.py — the STOX distributed node sync engine.

Every STOX node (outlet, head office, relay) keeps its own database. A node
writes an immutable business event to its own log, then replicates that event
to each authorized peer. Replication is durable and per destination:

  mesh_events   the immutable event log, signed by the origin node
  mesh_outbox   one row per (event, destination): pending -> acked
  mesh_inbox    accepted event ids, used for deduplication
  mesh_peers    which nodes may replicate which entities to this node
  mesh_rejects  every refused envelope, with the reason

An event is acknowledged only after it is committed to the receiver's log.
Nothing is overwritten: an event id is unique, and two revisions of the same
document from different outlets are reported as a conflict, never merged.

The engine talks SQL to both SQLite and PostgreSQL, so a node can run a local
PostgreSQL database and the acceptance run can use one SQLite file per node.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterable

SCHEMA_VERSION = "mesh-1"
SOFTWARE = "STOX 2.0"

SCHEMA = """
create table if not exists mesh_node (
  node_id text primary key,
  kind text not null,
  name text not null,
  created_at text not null
);

create table if not exists mesh_events (
  event_id text primary key,
  origin_node text not null,
  origin_seq integer not null,
  entity text not null,
  entity_id text,
  event_type text not null,
  occurred_at text not null,
  document_id text,
  document_version integer,
  payload text not null,
  payload_hash text not null,
  document_hash text,
  signature text not null,
  received_at text not null,
  received_from text
);

create unique index if not exists mesh_events_origin_seq
  on mesh_events (origin_node, origin_seq);
create index if not exists mesh_events_entity
  on mesh_events (entity, entity_id);

create table if not exists mesh_inbox (
  event_id text primary key,
  origin_node text not null,
  received_at text not null,
  received_from text
);

create table if not exists mesh_outbox (
  event_id text not null,
  destination text not null,
  state text not null default 'pending',
  attempts integer not null default 0,
  last_error text,
  updated_at text not null,
  primary key (event_id, destination)
);
create index if not exists mesh_outbox_state
  on mesh_outbox (destination, state);

create table if not exists mesh_peers (
  peer_id text primary key,
  role text not null default 'outlet',
  entities text,
  types text,
  active integer not null default 1,
  outbound integer not null default 1,
  added_at text not null
);

create table if not exists mesh_rejects (
  id text primary key,
  event_id text,
  peer_id text,
  reason text not null,
  seen_at text not null
);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def canonical(body: dict[str, Any]) -> bytes:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sign(body: dict[str, Any], key: str) -> str:
    return hmac.new(key.encode("utf-8"), canonical(body), hashlib.sha256).hexdigest()


def verify(env: dict[str, Any], key: str) -> bool:
    sig = env.get("signature")
    body = {k: v for k, v in env.items() if k != "signature"}
    if not sig or not body.get("event_id") or not body.get("origin_node"):
        return False
    return hmac.compare_digest(sig, sign(body, key))


class DB:
    """Small SQL adapter: one file (SQLite) or one URI (PostgreSQL)."""

    def __init__(self, target: str, timeout: int = 10):
        self.is_pg = target.startswith(("postgres://", "postgresql://"))
        if self.is_pg:
            import psycopg
            from psycopg.rows import dict_row

            self._dict_row = dict_row
            self.conn = psycopg.connect(target, connect_timeout=timeout, autocommit=True)
        else:
            self.path = target
            self.conn = sqlite3.connect(target, isolation_level=None, timeout=timeout)
            self.conn.row_factory = sqlite3.Row

    def _sql(self, sql: str) -> str:
        return sql if not self.is_pg else sql.replace("?", "%s")

    def rows(self, sql: str, params: Iterable[Any] = ()) -> list[dict[str, Any]]:
        if self.is_pg:
            with self.conn.cursor(row_factory=self._dict_row) as cur:
                cur.execute(self._sql(sql), tuple(params))
                return list(cur.fetchall())
        return [dict(r) for r in self.conn.execute(self._sql(sql), tuple(params)).fetchall()]

    def row(self, sql: str, params: Iterable[Any] = ()) -> dict[str, Any] | None:
        out = self.rows(sql, params)
        return out[0] if out else None

    def run(self, sql: str, params: Iterable[Any] = ()) -> int:
        if self.is_pg:
            with self.conn.cursor() as cur:
                cur.execute(self._sql(sql), tuple(params))
                return cur.rowcount
        return self.conn.execute(self._sql(sql), tuple(params)).rowcount

    def script(self, sql: str) -> None:
        if self.is_pg:
            self.conn.execute(sql)
        else:
            self.conn.executescript(sql)

    @contextmanager
    def tx(self):
        if self.is_pg:
            with self.conn.transaction():
                yield
        else:
            self.conn.execute("begin immediate")
            try:
                yield
            except Exception:
                self.conn.execute("rollback")
                raise
            else:
                self.conn.execute("commit")

    def close(self) -> None:
        self.conn.close()


class Mesh:
    """One STOX node: its own log, outbox, inbox, peers and permissions."""

    def __init__(self, node_id: str, kind: str, name: str, target: str, key: str):
        self.node_id = node_id
        self.kind = kind
        self.name = name
        self.key = key
        self.db = DB(target)
        self.db.script(SCHEMA)
        self.db.run(
            "insert into mesh_node (node_id, kind, name, created_at) values (?, ?, ?, ?) "
            "on conflict (node_id) do update set kind = excluded.kind, name = excluded.name",
            (node_id, kind, name, now()),
        )

    # ---- identity -------------------------------------------------------
    @property
    def software(self) -> dict[str, str]:
        return {"software": SOFTWARE, "schema": SCHEMA_VERSION}

    def node(self) -> dict[str, Any] | None:
        return self.db.row("select node_id, kind, name, created_at from mesh_node where node_id = ?", (self.node_id,))

    def close(self) -> None:
        self.db.close()

    # ---- peers and permissions -----------------------------------------
    def add_peer(
        self,
        peer_id: str,
        role: str = "outlet",
        entities: Iterable[str] | None = None,
        types: Iterable[str] | None = None,
        outbound: bool = True,
    ) -> None:
        self.db.run(
            "insert into mesh_peers (peer_id, role, entities, types, active, outbound, added_at) "
            "values (?, ?, ?, ?, 1, ?, ?) "
            "on conflict (peer_id) do update set role = excluded.role, entities = excluded.entities, "
            "types = excluded.types, active = 1, outbound = excluded.outbound",
            (
                peer_id,
                role,
                json.dumps(sorted(entities)) if entities is not None else None,
                json.dumps(sorted(types)) if types is not None else None,
                1 if outbound else 0,
                now(),
            ),
        )

    def set_peer_active(self, peer_id: str, active: bool) -> None:
        self.db.run("update mesh_peers set active = ? where peer_id = ?", (1 if active else 0, peer_id))

    def peers(self) -> list[dict[str, Any]]:
        rows = self.db.rows("select * from mesh_peers order by peer_id")
        for r in rows:
            r["entities"] = json.loads(r["entities"]) if r["entities"] else None
            r["types"] = json.loads(r["types"]) if r["types"] else None
            r["active"] = bool(r["active"])
            r["outbound"] = bool(r["outbound"])
        return rows

    def outbound_peers(self) -> list[str]:
        return [r["peer_id"] for r in self.peers() if r["active"] and r["outbound"]]

    def authorized(self, peer_id: str, entity: str, event_type: str) -> bool:
        if peer_id == self.node_id:
            return True
        peer = self.db.row("select * from mesh_peers where peer_id = ? and active = 1", (peer_id,))
        if not peer:
            return False
        entities = json.loads(peer["entities"]) if peer["entities"] else None
        types = json.loads(peer["types"]) if peer["types"] else None
        if entities is not None and entity not in entities:
            return False
        if types is not None and event_type not in types:
            return False
        return True

    # ---- append (local write) ------------------------------------------
    def append(
        self,
        entity: str,
        entity_id: str,
        event_type: str,
        payload: dict[str, Any] | None = None,
        document_id: str | None = None,
        document_version: int | None = None,
    ) -> dict[str, Any]:
        payload = payload or {}
        with self.db.tx():
            last = self.db.row(
                "select coalesce(max(origin_seq), 0) as n from mesh_events where origin_node = ?",
                (self.node_id,),
            )
            seq = int(last["n"]) + 1
            body = {
                "event_id": f"{self.node_id}:{seq}",
                "origin_node": self.node_id,
                "origin_seq": seq,
                "entity": entity,
                "entity_id": entity_id,
                "event_type": event_type,
                "occurred_at": now(),
                "document_id": document_id,
                "document_version": document_version,
                "payload": payload,
                "software": SCHEMA_VERSION,
            }
            payload_hash = hashlib.sha256(canonical(payload)).hexdigest()
            document_hash = hashlib.sha256(
                canonical({"document_id": document_id, "version": document_version, "payload": payload})
            ).hexdigest()
            env = {**body, "signature": sign(body, self.key)}
            self.db.run(
                "insert into mesh_events (event_id, origin_node, origin_seq, entity, entity_id, event_type, "
                "occurred_at, document_id, document_version, payload, payload_hash, document_hash, signature, "
                "received_at, received_from) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    body["event_id"], self.node_id, seq, entity, entity_id, event_type, body["occurred_at"],
                    document_id, document_version, json.dumps(payload, sort_keys=True), payload_hash,
                    document_hash, env["signature"], body["occurred_at"], "local",
                ),
            )
            for peer in self.outbound_peers():
                self.db.run(
                    "insert into mesh_outbox (event_id, destination, state, attempts, updated_at) "
                    "values (?, ?, 'pending', 0, ?) on conflict (event_id, destination) do nothing",
                    (body["event_id"], peer, now()),
                )
        return env

    # ---- receive (remote write) ----------------------------------------
    def receive(self, env: dict[str, Any], from_peer: str | None = None) -> dict[str, Any]:
        event_id = env.get("event_id")
        if not verify(env, self.key):
            return self._reject(event_id, from_peer, "bad_signature")
        if not env.get("origin_seq") or not env.get("entity") or not env.get("event_type"):
            return self._reject(event_id, from_peer, "invalid")
        if not self.authorized(str(env["origin_node"]), str(env["entity"]), str(env["event_type"])):
            return self._reject(event_id, from_peer, "not_authorized")
        payload = env.get("payload") or {}
        payload_hash = hashlib.sha256(canonical(payload)).hexdigest()
        document_hash = hashlib.sha256(
            canonical(
                {
                    "document_id": env.get("document_id"),
                    "version": env.get("document_version"),
                    "payload": payload,
                }
            )
        ).hexdigest()
        with self.db.tx():
            seen = self.db.row("select event_id from mesh_inbox where event_id = ?", (event_id,))
            if seen:
                return {"status": "duplicate", "event_id": event_id, "acked": True}
            self.db.run(
                "insert into mesh_events (event_id, origin_node, origin_seq, entity, entity_id, event_type, "
                "occurred_at, document_id, document_version, payload, payload_hash, document_hash, signature, "
                "received_at, received_from) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    event_id, env["origin_node"], int(env["origin_seq"]), env["entity"], env.get("entity_id"),
                    env["event_type"], env.get("occurred_at") or now(), env.get("document_id"),
                    env.get("document_version"), json.dumps(payload, sort_keys=True), payload_hash,
                    document_hash, env["signature"], now(), from_peer,
                ),
            )
            self.db.run(
                "insert into mesh_inbox (event_id, origin_node, received_at, received_from) values (?, ?, ?, ?)",
                (event_id, env["origin_node"], now(), from_peer),
            )
        # Durable acceptance: the row is committed before the ack is returned.
        return {"status": "accepted", "event_id": event_id, "acked": True}

    def _reject(self, event_id: str | None, peer_id: str | None, reason: str) -> dict[str, Any]:
        self.db.run(
            "insert into mesh_rejects (id, event_id, peer_id, reason, seen_at) values (?, ?, ?, ?, ?)",
            (f"{self.node_id}:{now()}:{event_id}", event_id, peer_id, reason, now()),
        )
        with self.db.tx():
            if event_id and peer_id:
                self.db.run(
                    "update mesh_outbox set attempts = attempts + 1, last_error = ?, updated_at = ? "
                    "where event_id = ? and destination = ?",
                    (reason, now(), event_id, peer_id),
                )
        return {"status": reason, "event_id": event_id, "acked": False}

    # ---- outbox and acknowledgements -----------------------------------
    def pending(self, destination: str | None = None) -> list[dict[str, Any]]:
        if destination:
            return self.db.rows(
                "select * from mesh_outbox where destination = ? and state = 'pending' order by event_id",
                (destination,),
            )
        return self.db.rows("select * from mesh_outbox where state = 'pending' order by destination, event_id")

    def envelope(self, event_id: str) -> dict[str, Any]:
        row = self.db.row("select * from mesh_events where event_id = ?", (event_id,))
        if not row:
            raise KeyError(event_id)
        body = {
            "event_id": row["event_id"],
            "origin_node": row["origin_node"],
            "origin_seq": row["origin_seq"],
            "entity": row["entity"],
            "entity_id": row["entity_id"],
            "event_type": row["event_type"],
            "occurred_at": row["occurred_at"],
            "document_id": row["document_id"],
            "document_version": row["document_version"],
            "payload": json.loads(row["payload"]),
            "software": SCHEMA_VERSION,
        }
        return {**body, "signature": row["signature"]}

    def ack(self, destination: str, event_ids: Iterable[str]) -> int:
        n = 0
        for event_id in event_ids:
            n += self.db.run(
                "update mesh_outbox set state = 'acked', attempts = attempts + 1, last_error = null, "
                "updated_at = ? where event_id = ? and destination = ?",
                (now(), event_id, destination),
            )
        return n

    @staticmethod
    def retry_ready(row: Any) -> bool:
        """A failed send waits before the next try: 5 s, then double, up to 5 min."""
        attempts = int(row["attempts"] or 0)
        if attempts <= 0:
            return True
        try:
            last = datetime.fromisoformat(str(row["updated_at"]).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            return True
        delay = min(300, 5 * (2 ** min(attempts - 1, 6)))
        return (datetime.now(timezone.utc) - last).total_seconds() >= delay

    def push(self, peer_id: str, network: "MeshNetwork", relay: str | None = None) -> dict[str, Any]:
        rows = self.pending(peer_id)
        if relay is None:
            # A different route is an explicit choice: the relay attempt ignores
            # the backoff that a failed direct attempt put on the destination.
            rows = [row for row in rows if self.retry_ready(row)]
        if not rows:
            return {"ok": True, "sent": 0, "acked": 0, "detail": "nothing pending"}
        envs = [self.envelope(r["event_id"]) for r in rows]
        result = network.deliver(self.node_id, peer_id, envs, relay=relay)
        acked = set(result.get("acked") or [])
        if acked:
            self.ack(peer_id, acked)
        waiting = [r["event_id"] for r in rows if r["event_id"] not in acked]
        if waiting:
            reason = str(result.get("detail") or "not acknowledged")[:300]
            for event_id in waiting:
                self.db.run(
                    "update mesh_outbox set attempts = attempts + 1, last_error = ?, "
                    "updated_at = ? where event_id = ? and destination = ?",
                    (reason, now(), event_id, peer_id),
                )
        return {
            "ok": result.get("ok", False),
            "sent": len(envs),
            "acked": len(acked),
            "waiting": len(waiting),
            "detail": result.get("detail", ""),
        }

    def push_all(self, network: "MeshNetwork", relay: str | None = None) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for peer in self.outbound_peers():
            out[peer] = self.push(peer, network, relay=relay)
        return out

    def outbox_status(self) -> list[dict[str, Any]]:
        rows = self.db.rows(
            "select destination, state, count(*) as n from mesh_outbox group by destination, state "
            "order by destination, state"
        )
        return rows

    # ---- read and recover ----------------------------------------------
    def events(self, origin: str | None = None, since_seq: int = 0, limit: int = 500) -> list[dict[str, Any]]:
        if origin:
            rows = self.db.rows(
                "select event_id, origin_node, origin_seq, entity, entity_id, event_type, occurred_at, "
                "document_id, document_version, payload from mesh_events "
                "where origin_node = ? and origin_seq > ? order by origin_seq limit ?",
                (origin, since_seq, limit),
            )
        else:
            rows = self.db.rows(
                "select event_id, origin_node, origin_seq, entity, entity_id, event_type, occurred_at, "
                "document_id, document_version, payload from mesh_events order by origin_node, origin_seq limit ?",
                (limit,),
            )
        for r in rows:
            r["payload"] = json.loads(r["payload"])
        return rows

    def event_count(self, origin: str | None = None) -> int:
        row = (
            self.db.row("select count(*) as n from mesh_events where origin_node = ?", (origin,))
            if origin
            else self.db.row("select count(*) as n from mesh_events")
        )
        return int(row["n"]) if row else 0

    def report(self) -> dict[str, Any]:
        rows = self.db.rows(
            "select origin_node, entity, event_type, count(*) as n from mesh_events "
            "group by origin_node, entity, event_type order by origin_node, entity, event_type"
        )
        by_origin: dict[str, int] = {}
        for r in rows:
            by_origin[r["origin_node"]] = by_origin.get(r["origin_node"], 0) + int(r["n"])
        return {"node": self.node_id, "total": self.event_count(), "by_origin": by_origin, "rows": rows}

    def branch_view(self, origin: str) -> list[dict[str, Any]]:
        """Head office: read one outlet's replicated transactions only."""
        return self.events(origin=origin)

    def peer_export(self, since: dict[str, int], requester: str) -> list[dict[str, Any]]:
        peer = self.db.row("select * from mesh_peers where peer_id = ? and active = 1", (requester,))
        if not peer:
            raise PermissionError(f"{requester} is not an authorized peer of {self.node_id}")
        count = max(int(since.get(self.node_id, 0)), max((int(v) for v in since.values()), default=0))
        return [self.envelope(e["event_id"]) for e in self.events(since_seq=count)]

    def catch_up(self, peer_id: str, network: "MeshNetwork") -> dict[str, Any]:
        since = {
            r["origin_node"]: int(r["n"])
            for r in self.db.rows(
                "select origin_node, max(origin_seq) as n from mesh_events group by origin_node"
            )
        }
        resp = network.request(self.node_id, peer_id, "peer_export", since=since, requester=self.node_id)
        accepted = duplicated = 0
        for env in resp.get("events", []):
            if not self.authorized(str(env.get("origin_node")), str(env.get("entity")), str(env.get("event_type"))):
                continue
            res = self.receive(env, from_peer=peer_id)
            if res["status"] == "accepted":
                accepted += 1
            elif res["status"] == "duplicate":
                duplicated += 1
        return {"ok": True, "accepted": accepted, "duplicate": duplicated, "offered": len(resp.get("events", []))}

    def conflicts(self) -> list[dict[str, Any]]:
        rows = self.db.rows(
            "select document_id, document_version, count(distinct document_hash) as heads "
            "from mesh_events where document_id is not null "
            "group by document_id, document_version having count(distinct document_hash) > 1"
        )
        for r in rows:
            r["origins"] = [
                x["origin_node"]
                for x in self.db.rows(
                    "select distinct origin_node from mesh_events where document_id = ? and document_version = ?",
                    (r["document_id"], r["document_version"]),
                )
            ]
        return rows


class MeshNetwork:
    """Peer links between nodes. A link can be cut to simulate an outage."""

    def __init__(self, key: str):
        self.key = key
        self.nodes: dict[str, Mesh] = {}
        self.links: set[frozenset[str]] = set()

    def add(self, mesh: Mesh) -> None:
        self.nodes[mesh.node_id] = mesh

    def replace(self, mesh: Mesh) -> None:
        self.nodes[mesh.node_id] = mesh

    def link(self, a: str, b: str) -> None:
        self.links.add(frozenset((a, b)))

    def cut(self, a: str, b: str) -> None:
        self.links.discard(frozenset((a, b)))

    def connected(self, a: str, b: str) -> bool:
        return frozenset((a, b)) in self.links

    def deliver(
        self,
        src: str,
        dst: str,
        envs: list[dict[str, Any]],
        relay: str | None = None,
    ) -> dict[str, Any]:
        if relay:
            if not (self.connected(src, relay) and self.connected(relay, dst)):
                return {"ok": False, "acked": [], "detail": f"relay {relay} is unreachable"}
            for env in envs:
                if not verify(env, self.key):
                    return {"ok": False, "acked": [], "detail": "relay refused a bad signature"}
            via = relay
        else:
            if not self.connected(src, dst):
                return {"ok": False, "acked": [], "detail": f"link {src}-{dst} is down"}
            via = src
        node = self.nodes.get(dst)
        if not node:
            return {"ok": False, "acked": [], "detail": f"{dst} is not running"}
        acked: list[str] = []
        statuses: list[str] = []
        for env in envs:
            res = node.receive(env, from_peer=src)
            statuses.append(res["status"])
            if res.get("acked"):
                acked.append(res["event_id"])
        return {
            "ok": True,
            "acked": acked,
            "detail": ",".join(sorted(set(statuses))) if statuses else "",
        }

    def request(self, src: str, dst: str, method: str, **kwargs: Any) -> Any:
        if not self.connected(src, dst):
            raise ConnectionError(f"link {src}-{dst} is down")
        node = self.nodes.get(dst)
        if not node:
            raise ConnectionError(f"{dst} is not running")
        return getattr(node, method)(**kwargs)
