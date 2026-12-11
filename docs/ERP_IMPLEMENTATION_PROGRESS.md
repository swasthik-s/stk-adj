# STOX ERP — implementation progress

Last updated: 2026-12-11. This file records what is built and proven, not what is
planned. Read it first in a new session.

## Baseline

STOX is one Electron desktop app: Next.js 16 frontend, FastAPI backend, Supabase
PostgreSQL for the item master, optional MongoDB for the archive. The existing
build is kept: same name, same framework, same Supabase project, same API
contracts. No module was replaced.

Existing modules are unchanged: workspace overview, item master, PDF to Excel,
image to Excel, negative stock, master audit, item fixer, image fixer, item
templates, custom layouts, repricer, risk analyser, order creator, promotion hub,
reports, AI workspace, label designer, labels, batch print, approvals,
administration, archive, database, settings.

New modules on top of them: item intelligence, stock movements, reconciliation,
exceptions, data quality, stock reports, system health, node & sync, procurement,
warehouse, finance, accounting control, production, assets, people, customers
(CRM), head office and users & access. The app now has 42 modules.

## Completed and proven

| Step | What was built | Evidence |
| --- | --- | --- |
| Inventory intelligence | 7 additive tables (`backend/migrations/001_inventory_intelligence.sql`), `Intel` engine, 15 `/api/intel/*` routes, 7 screens | `pytest`: 43 tests pass |
| Reconciliation | Opening + GRN + sales returns + transfer receipts + positive adjustments − sales − purchase returns − transfer issues − damages − negative adjustments; variance = actual − expected; incomplete data is not a discrepancy | Trial rows on branch `TEST-RECON`: 100 + 50 − 30 − 12 = 108 → `matched` |
| Detection and reports | 14 issue codes, 7 report kinds, saved runs | `/api/intel/detect`, `/api/intel/report` |
| Mesh engine | `backend/core/mesh.py`: event log, per-destination outbox, inbox, peers, rejects, relay, catch-up, conflicts | `scripts/mesh_acceptance.py`: 14/14 |
| Mesh tables | `backend/migrations/002_mesh.sql`, six additive tables | Applied to Supabase; `stox_migrations` holds `001_inventory_intelligence` and `002_mesh` |
| Node transport | `backend/core/mesh_http.py`: signed HTTP peer requests, relay forwarding, node settings, per-node migration | `scripts/mesh_http_acceptance.py`: 9/9 over three real processes |
| Node API and screen | `/api/mesh/*` routes and the **Node & sync** screen | `next build` passes; screen not yet opened in a browser |
| Procurement | Suppliers, purchase orders, goods receipts, supplier invoices and the three-way match in `backend/core/erp.py`; tables in `003_erp.sql` | `scripts/erp_acceptance.py`: 32/32 |
| Finance | Payments, double-entry ledger lines and open payable, built from saved documents | `scripts/erp_acceptance.py`: debit equals credit |
| Users and access | Salted PBKDF2 passwords, 12-hour sessions, four roles, first-account setup, audit rows | `scripts/erp_acceptance.py`: 32/32 |
| Head office console | Outlet selector over `/api/mesh/events?origin=`, freshness, late-outlet banner, conflicts | `next build` and typecheck pass; not yet opened in a browser |
| Workflow events | Saving a reconciliation appends a node event when the PC is a node; approving a PO and receiving goods do the same | Code path guarded; PostgreSQL node run not proven |
| Warehouse | Bins, put-away from each GRN line, physical bin counts with expected and variance, returns to the supplier with the receipt cost reversed in the ledger | `scripts/ops_acceptance.py`: 53/53 |
| Accounting control | Factory chart of 15 accounts, a custom account rule that refuses a posting outside the chart, and a period lock that refuses a late posting | `scripts/ops_acceptance.py`: 53/53 |
| People | Employee register, leave requests with a day count, an overlap check and a decision | `scripts/ops_acceptance.py`: 53/53 |
| Production | Bills of materials with component quantities, production orders, planned against produced quantity and component usage | `scripts/ops_acceptance.py`: 53/53 |
| Assets | Asset register and straight-line monthly depreciation posted once per month to the ledger | `scripts/ops_acceptance.py`: 53/53 |
| Customers (CRM) | Customer records and an append-only activity log (note, call, visit, email, complaint, meeting) | `scripts/ops_acceptance.py`: 53/53 |
| Cluster CA and node certificates | One CA, one Ed25519 key pair and certificate per node, signed peer requests, a revocation list, and a TLS client and server context | `scripts/tls_acceptance.py`: 30/30 |
| Documentation | `docs/DISTRIBUTED-ARCHITECTURE.md`, this file, known issues, architecture, sync protocol, security model, decisions, roadmap | This set |

## Verification run on 2026-12-11

```text
.venv/Scripts/python.exe -m pytest -q tests          43 passed
npx tsc --noEmit                                     exit 0
npx eslint (new files)                               exit 0
npm run build                                        success
scripts/mesh_acceptance.py                           14/14 checks pass
scripts/mesh_http_acceptance.py                      9/9 checks pass
scripts/erp_acceptance.py                            32/32 checks pass
scripts/ops_acceptance.py                            53/53 checks pass
scripts/tls_acceptance.py                            30/30 checks pass
.venv/Scripts/python.exe -m backend.core.migrate     applied 004_erp_ops, skipped 001, 002 and 003
```

## Current state

- Every outlet node is configured by environment: `STOX_NODE_ID`,
  `STOX_NODE_KIND`, `STOX_NODE_NAME`, `STOX_NODE_DATABASE`, `STOX_MESH_KEY`,
  `STOX_NODE_URL`, `STOX_PEERS`.
- A node writes events with `POST /api/mesh/append`, sends them with
  `POST /api/mesh/push`, and recovers with `POST /api/mesh/catch-up`.
- The acceptance runs use SQLite files. The engine also speaks PostgreSQL, but
  no PostgreSQL node has been tested on this PC because no server is installed.

## Certificates

Key material lives in `STOX_KEYS` (default `~/.stk-adj/keys`): `ca.pem`,
`nodes/<node>.pem`, `nodes/<node>-key.pem` and `revoked.txt`. Create it with
`scripts/make_node_identity.py ca` and `... node <id>`, or from the
**Certificates & TLS** section of the Node & sync screen. A peer request that
carries a certificate is checked against the CA, the certificate end date and
the revocation list. Without a certificate the shared cluster key is still
used, so an old LAN install keeps working.

## Automatic sync

`STOX_SYNC_SECONDS` starts one background timer in the local service. Each tick
pushes every pending event and recovers new events from every peer. A failed
send waits 5 s, then doubles the wait up to 5 minutes. Setting the value to 0
keeps the node quiet; the Node & sync screen still sends on demand.

## Exact next action

1. Turn TLS on for a pilot node: create the cluster CA, issue one certificate
   per lane, set `STOX_TLS=1`, serve uvicorn with `STOX_TLS_CERT` and
   `STOX_TLS_KEY`, and give every peer an `https://` URL.
2. Run every acceptance script against a PostgreSQL server once one exists.
3. Add per-outlet permission scopes and row-level security; reads are still
   open on the local node.

Then: a browser check of the new screens with real rows, and an encrypted
node backup with a restore test.
