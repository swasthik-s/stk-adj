# STOX ERP — release compatibility

## Current values

| Item | Value |
| --- | --- |
| Application version | 2.0.0 |
| Event schema | `mesh-1` |
| Node software label | `STOX 2.0` |
| Migrations | `001_inventory_intelligence`, `002_mesh` |

## Rules today

- Every envelope states `software`. A node refuses an envelope whose signature
  does not verify against the cluster key.
- An event type outside a peer's allow-list is refused and stays pending.
- Migrations are additive. A repeat run is skipped by checksum.
- There is no version registry, compatibility range, feature flag or staged
  rollout, so nodes must run the same build during an upgrade.

## Upgrade procedure that works now

1. Stop local work on the node.
2. Copy the node database file.
3. Install the new build on one node.
4. Start it; the tables are extended, never rewritten.
5. Check **Node & sync**: the event total must not fall.
6. Repeat on the next node.

If the new build fails, restore the copied database and the previous build. A
rollback of the application does not undo a migration, so the copy is the only
safe way back.

## Not built

Minimum and maximum supported versions, event schema negotiation, quarantine of
incompatible events, and a deployment history per node.
