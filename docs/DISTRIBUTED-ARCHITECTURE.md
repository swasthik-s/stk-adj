# STOX distributed outlet network

Every STOX node — outlet or head office — runs the full application with its own
local database. Nodes replicate immutable business events directly to each other.
Head office and the cloud are optional routes, not requirements.

The engine is `backend/core/mesh.py`. The proof is `scripts/mesh_acceptance.py`.

---

## Node model

| Node | Runs | Owns |
| --- | --- | --- |
| Outlet | STOX app, FastAPI, PostgreSQL, sync service, event log, outbox, inbox, backups | Its own transactions |
| Head office | The same STOX build, plus consolidation and administration | Its own transactions and replicated copies |
| Cloud relay | Relay, discovery, retention, backups, analytics | No business authority |

A node can be a browser on the shop floor or the packaged desktop build. Its local
work never waits for the network.

## The six replication tables

`backend/migrations/002_mesh.sql` creates them on each node. Every statement is additive.

| Table | Purpose |
| --- | --- |
| `mesh_node` | This node's id, kind and name |
| `mesh_events` | Immutable event log, origin signed, unique per origin and sequence |
| `mesh_outbox` | One row per event and destination: `pending` → `acked` |
| `mesh_inbox` | Accepted event ids, used for deduplication |
| `mesh_peers` | Authorized peers, with allowed entities and event types |
| `mesh_rejects` | Every refused envelope and the reason |

## Event envelope

```json
{
  "event_id": "A:41",
  "origin_node": "A",
  "origin_seq": 41,
  "entity": "stock",
  "entity_id": "IT-001",
  "event_type": "GRN",
  "occurred_at": "2026-12-11T09:15:22.311Z",
  "document_id": "GRN-4471",
  "document_version": 1,
  "payload": { "item_no": "IT-001", "qty": 10 },
  "software": "mesh-1",
  "signature": "hmac-sha256 of the canonical body"
}
```

Every field is inside the signature. The signature uses the cluster key, so a
relay can check an envelope without re-signing it and without the origin's
private material.

## Delivery rules

1. **Append is local and durable.** The event and one outbox row per outbound
   peer are written in one transaction.
2. **Ack means committed.** A receiver writes the event and the inbox row, then
   returns an ack. A crash before the commit means no ack, so the sender retries.
3. **Deduplication is by event id.** A second delivery returns `duplicate` and
   changes nothing.
4. **Status is per destination.** An event acked by B stays `pending` for C and
   head office. There is no global "sent" flag.
5. **Permissions are checked by the receiver.** An unlisted node and an entity
   outside the peer's allow-list are both refused and recorded in `mesh_rejects`.
6. **Recovery is pull-based.** `catch_up` asks a peer for events after the highest
   sequence this node already holds from each origin.
7. **No last-write-wins.** Events are immutable. Two revisions of the same
   document version from different outlets are reported by `conflicts()`, never
   merged or overwritten.

## Routes

| Route | When it is used |
| --- | --- |
| Direct peer link | Normal outlet-to-outlet and outlet-to-head replication |
| Relay | Direct link down; the relay checks the signature and forwards |
| Catch-up from a peer | Reconnection, a missed batch, or a rebuilt node |

A local LAN, private WAN, VPN or internet link can carry any of them. The engine
does not care which, because it hands a signed envelope to a transport.

## Acceptance result

`python scripts/mesh_acceptance.py` builds four outlet nodes and one head-office
node, each with an independent database file, plus a cloud relay. It runs all
fourteen checks from the specification and prints PASS or FAIL with evidence.

Last run: **14 / 14 pass**. The run creates real rows, cuts and restores links,
restarts a node, replays a duplicate, and compares head-office totals with each
outlet's own log.

## HTTP transport

`backend/core/mesh_http.py` moves the signed envelopes between machines. It has
the same two methods as the in-process network (`deliver` and `request`), so the
engine and its tests did not change.

A node is configured from the environment:

| Setting | Meaning |
| --- | --- |
| `STOX_NODE_ID` | Unique node id, for example `OUT-001` |
| `STOX_NODE_KIND` | `outlet`, `office` or `relay` |
| `STOX_NODE_DATABASE` | This node's own database: a SQLite file or a `postgres://` URI |
| `STOX_MESH_KEY` | The shared cluster key that signs every envelope |
| `STOX_PEERS` | JSON list of `{"id","url","role","entities","types"}` |

Every peer request carries `x-stox-node`, `x-stox-at` and `x-stox-signature`.
The signature covers the node, the path, the time and the SHA-256 of the body. A
receiver refuses a bad signature (401), a time stamp older than 5 minutes (401)
and a node that is not in its peer list (403). The envelope signature is checked
again by `mesh.receive`, so a relay cannot change the business event.

| Route | Use |
| --- | --- |
| `GET /api/mesh/status` | Node, peers, per-destination outbox, freshness, conflicts, refusals |
| `POST /api/mesh/append` | Write one local business event |
| `POST /api/mesh/push` | Send pending events to one peer, or to all, directly or through a relay |
| `POST /api/mesh/catch-up` | Ask a peer for the events this node is missing |
| `POST /api/mesh/inbound` | Peer only: receive a batch, or forward it as a relay |
| `POST /api/mesh/export` | Peer only: return events after a sequence checkpoint |
| `GET /api/mesh/events` | Replicated events, by origin |

The **Node & sync** screen reads `status` and offers send and recover. When the
node settings are missing, it shows which settings are missing and sends nothing.

### Transport acceptance result

`python scripts/mesh_http_acceptance.py` starts three separate FastAPI processes
on 127.0.0.1, each with its own SQLite database: outlet A, outlet B and relay R.
It then talks to them only over HTTP.

Last run: **9 / 9 checks pass**. It proves direct delivery, per-destination
state, relay forwarding without a new event, refusal of an unsigned request, a
node outside the peer list, catch-up with duplicates, and a reported conflict
between two origins. Nothing is simulated inside one process.

## What is not built yet

| Gap | Effect |
| --- | --- |
| TLS and node certificates | The transport signs requests, but the channel is plain HTTP. Use a VPN or a reverse proxy with TLS until certificates exist. |
| Peer discovery | Peers are configured in `STOX_PEERS` or `mesh_peers`. Automatic discovery needs the cloud registry. |
| Head-office screen | Head office can read any origin through `branch_view`, but there is no consolidated outlet selector screen yet. |
| PostgreSQL run | The engine speaks both SQLite and PostgreSQL, but the acceptance run used SQLite files because this PC has no PostgreSQL server. `--postgres-uri-template` runs the same checks on five PostgreSQL databases. |
| Outlet login | Each node needs its own user login before it leaves a trusted LAN. |
| Shipping events from the stock workflow | `append` exists and `POST /api/mesh/append` works, but the reconciliation and adjustment screens do not call it yet. |
