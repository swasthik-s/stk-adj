# STOX ERP — known issues and limits

Every item below is a real limit of the current code. None of them is hidden in
the interface: a screen says what is missing instead of showing a value.

## Distributed network

| Issue | Effect | Workaround |
| --- | --- | --- |
| TLS is built but off by default | Peer requests are signed, but the channel is plain HTTP until an operator sets `STOX_TLS=1` and uses `https://` peer URLs | Create the cluster CA, issue one certificate per node, then serve uvicorn with `STOX_TLS_CERT` and `STOX_TLS_KEY` |
| A TLS run has not been made between two real machines | The TLS handshake, the CA check and the certificate refusal are proven on one PC only | Run `scripts/tls_acceptance.py`, then pilot one pair of nodes |
| A node without a certificate still uses the shared key | An old install keeps working, but that request proves only the cluster secret, not the machine | Issue a certificate for every node before a node leaves a trusted LAN |
| No automatic peer discovery | Peers are configured by hand | Add each peer to `STOX_PEERS` |
| Automatic sync is off by default | A node sends only when an operator presses Send | Set `STOX_SYNC_SECONDS=300` on the node |
| Backoff blocks a manual retry | A failed send waits 5 s, then doubles up to 5 minutes; a relay attempt ignores the wait | Wait, change the route, or use the relay |
| One relay hop | A relay forwards to a peer it can reach directly; it does not chain further | Give the relay a route to every destination |
| Head-office screen not opened in a browser | The screen exists and builds, but nobody has clicked it | Open **Head office** with a configured node |
| Adjustment screens do not append events | Reconciliation, PO approval and goods receipt do; a manual stock adjustment does not | Use `POST /api/mesh/append` |
| PostgreSQL node run unproven | Both scripts ran on SQLite files | Run with `--postgres-uri-template` when a server exists |
| No backup or restore test of a node database | RPO and RTO are unknown | Copy the node database while stopped, then restore and compare counts |

## Inventory intelligence

| Issue | Effect |
| --- | --- |
| No iTrade source rows in Supabase | No live variance, exception or report row can appear |
| iTrade connection details unknown | The 2 AM agent cannot be written until the database type, host, read-only login and table names are supplied |
| MongoDB is not configured | Archive, saved settings, saved templates and layouts return 503 |
| No browser check of the new screen | The Node & sync screen builds and type-checks, but it has not been opened and clicked |

## Project

| Issue | Effect |
| --- | --- |
| Some ERP parts are not built | Warehouse, chart of accounts, periods, people, production, assets and CRM now exist. Sales orders, pricing governance, payroll payment and a catalogue of production cost layers do not. |
| No database RLS policies | Permissions are enforced in the API, not per outlet row in PostgreSQL |
| Reads are open on the local node | A signed-in user is needed to write, but any client that can reach the API can read it. Bind the API to 127.0.0.1. |
| No tax engine | Tax is a figure on the supplier invoice; there is no rate table or tax report |
| No encryption at rest for node databases | SQLite files are plain |
| No PDF converter installed | `pandoc`, LibreOffice and `wkhtmltopdf` are absent; Markdown or the browser print dialog is the only route to PDF |
