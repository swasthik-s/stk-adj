# STOX ERP — architecture

## One product, many nodes

STOX is one application installed at every outlet and at head office. Each
installation is a node with its own database and its own event log. There is no
central transaction gateway.

| Node | Runs | Owns |
| --- | --- | --- |
| Outlet | Next.js UI, FastAPI, node database, sync service, backups | Its own stock, documents and users |
| Head office | The same build plus consolidation and administration | Its own transactions and replicated copies |
| Relay | FastAPI node with peer routes only | No business authority |

## Layers inside a node

```text
Next.js screens
    |  /api/intel/*        item, stock, reconciliation, reports
    |  /api/mesh/*         node status, append, push, catch-up
FastAPI (backend/index.py)
    |-- core/mesh_http.py  node settings, signed peer requests, relay
    |-- core/mesh.py       event log, outbox, inbox, peers, conflicts
    |-- core/intel.py      movements, reconciliation, detection, reports
    |-- core/migrate.py    additive migrations, checksummed
    |-- core/pg_store.py   item master
Node database (PostgreSQL or SQLite for acceptance)
```

## Data ownership

1. An outlet owns the transactions it creates. It is the only writer of them.
2. Head office owns its own transactions and keeps read-only replicas of outlet
   events. It does not overwrite a posted outlet document.
3. Master data has a designated owner (head office by default). A local change
   is a new version with a source and an effective date, not an overwrite.
4. Events are immutable. A correction is a new event or a reversal.

## Synchronization

Events are appended locally in one transaction with one outbox row per outbound
peer. A receiver commits the event, then acknowledges. Status is kept per
destination. Missing ranges are recovered by pull (`catch_up`). Conflicts are
reported by document id and version and are never merged.

See `docs/ERP_SYNC_PROTOCOL.md` and `docs/DISTRIBUTED-ARCHITECTURE.md`.

## Security boundary

- Peer requests carry a node id, a time stamp and an HMAC-SHA256 signature over
  the node, path, time and body hash. The window is 5 minutes.
- The receiver checks that the caller is in its peer list (403 if not).
- Every envelope is signed again on its own fields, so a relay cannot alter it.
- Refusals are stored in `mesh_rejects` with a reason.
- The transport is HTTP today. TLS and node certificates are not built.

## Deployment

One build supports both roles. `STOX_NODE_ID`, `STOX_NODE_KIND`,
`STOX_NODE_DATABASE`, `STOX_MESH_KEY`, `STOX_NODE_URL` and `STOX_PEERS` decide
the role and the peers at start-up. A node with missing settings runs the rest of
STOX normally and reports the missing keys on the Node & sync screen.
