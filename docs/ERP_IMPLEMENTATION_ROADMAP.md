# STOX ERP — roadmap

Status words: **done** (built and checked), **partial** (one part works),
**next**, **later**. A phase is not done until its acceptance check has run.

## Phase 0 — Audit — done

Repository, stack, modules, data and risks recorded in
`docs/ERP_TRANSFORMATION_AUDIT.md`.

## Phase 1 — ERP foundation — partial

Organization and outlets exist. Local users, four roles, salted password hashes,
sessions and audit rows are built (`003_erp.sql`). Permission scopes per outlet,
document numbering series and a shared approval engine are not built.

## Phase 2 — Distributed node foundation — done

Node identity from settings, own database, event model, immutable log,
per-destination outbox, durable inbox, peer list, refusals, checksummed additive
migrations. Proof: `scripts/mesh_acceptance.py` 14/14.

## Phase 3 — Peer-to-peer synchronization — done

Direct signed HTTP delivery, relay forwarding, catch-up, duplicate detection,
per-destination status, conflicts, a status screen and backoff with an optional
sync timer (`STOX_SYNC_SECONDS`) are done. TLS with a cluster CA, one Ed25519
certificate per node, a revocation list and a certificate screen are done and
checked on one PC. Missing: automatic peer discovery and a TLS run between two
real machines.

## Phase 4 — Master-data governance — next

Ownership policy per entity, version numbers, effective dates, approved local
overrides, distribution acknowledgement. Not built.

## Phase 5 — Inventory engine — partial

Movements, snapshots, reconciliation, detection and a reconciliation event in
the node log work. Manual stock adjustments still do not append an event.
Costing layers are not built.

## Phase 6 — Procurement and warehouse — done

Suppliers, purchase orders, goods receipts, supplier invoices and the three-way
match are built and checked (`scripts/erp_acceptance.py` 32/32). Bins, put-away
from each GRN line, physical bin counts with expected and variance, and returns
to the supplier with the receipt posting reversed are built and checked
(`scripts/ops_acceptance.py` 53/53). Missing: multi-bin split suggestions and a
pick list.

## Phase 7 — Finance — partial

Supplier invoices, payments, double-entry ledger lines, a chart of 15 factory
accounts with a posting rule, a custom account screen and a month lock are built.
No tax rate table or tax report yet.

## Phase 8 — Real-time engine — later

No WebSocket or server-sent events. Screens reload on demand.

## Phase 9 — Enterprise modules — partial

People (employee register and leave), production (bills of materials and orders),
assets (register and straight-line depreciation) and CRM (customers and
activities) are built and checked. Sales orders, pricing governance, payroll
payment and production cost layers are not built.

## Phase 10 — Head-office workspace — partial

Outlet selector, replicated events, freshness and a late-outlet banner exist on
the **Head office** screen. Consolidated multi-outlet reporting is not built.

## Phase 11 — Version and deployment management — later

No node version registry, compatibility matrix or staged rollout.

## Phase 12 — Disaster recovery and security — later

No encrypted backup, restore test, certificate revocation or node replacement
run. The limits are listed in `docs/ERP_KNOWN_ISSUES.md`.

## Phase 13 — Final validation — continuous

Current evidence: `pytest` 43 pass, ERP 32/32, ops 53/53, TLS 30/30, `tsc`
exit 0, eslint exit 0 on new files, `next build` success, mesh 14/14, HTTP
transport 9/9.
