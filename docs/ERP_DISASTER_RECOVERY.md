# STOX ERP — disaster recovery

## What exists today

- Each node has its own database file or PostgreSQL database. No other node is
  needed to read it.
- The event log is immutable and holds one row per event per origin, so a
  rebuilt node can pull history from any peer that kept it: `POST /api/mesh/catch-up`.
- A node database can be migrated from scratch: `mesh.py` creates the six tables
  on first start, and `backend/core/migrate.py` applies the addititive files with
  a checksum record.
- There is no backup job and no restore test yet. RPO and RTO are unknown.

## Recovery plan for one outlet

1. Install the same STOX build on the replacement PC.
2. Set the same `STOX_NODE_ID` and the peer list.
3. Restore the last copy of the node database, if one exists.
4. If no copy exists, start with an empty node database and run catch-up from
   every peer. The log then holds every event those peers kept.
5. Compare `GET /api/mesh/status` event counts per origin with each peer.
6. Resolve conflicts before new work: the Conflicts table lists every document
   with two versions.
7. Keep the old node off the network. Two live copies of one node id would both
   sign events with the same identity.

## Not built

- Scheduled, encrypted backup and retention.
- A restore test with a measured RPO and RTO.
- Node replacement with a new identity, and revocation of the old one.
- Event copies held at other nodes by policy.
