# STOX ERP — transformation audit

Audit date: 2026-12-11, branch `main`, working tree with uncommitted changes.

## Stack found

| Layer | What is in the repository |
| --- | --- |
| Frontend | Next.js 16.5.1 (Turbopack), React, TypeScript, Tailwind, shadcn-style UI kit |
| Desktop | Electron main and preload scripts, electron-builder |
| Backend | FastAPI (`backend/index.py`), Python 3.11, psycopg 3, pandas, pdfplumber, OCR |
| Data | Supabase PostgreSQL for the item master; MongoDB for archive, settings, templates, layouts |
| Tests | `pytest` contract tests, Playwright absent |

## Module status

| Group | Modules | Status |
| --- | --- | --- |
| Documents | PDF to Excel, image to Excel | Working, backend does the work |
| Item master | Item master, item intelligence, negative stock, master audit, item fixer, image fixer, templates, layouts | Working; item data needs Supabase |
| Stock | Movements, reconciliation, exceptions, data quality, reports, health | Working; shows a red warning and names the missing source table until the agent writes rows |
| Commercial | Repricer, risk analyser, order creator, promotion hub, reports | Working on the current catalogue |
| Print | Label designer, labels, batch print | Working, ZPL and A4 output |
| Governance | Approvals, administration, archive, database, settings | Approvals and administration work; archive, settings persistence, saved templates and layouts return 503 without MongoDB |
| Network | Node & sync | New, reads this node's own database |

## Compatibility findings

1. The app already had a database chooser, so a node database is added beside it
   and does not change the Supabase setup.
2. Nothing was renamed: `MODULES`, route names, table names and env vars keep
   their meaning.
3. New database objects are additive and prefixed `stox_` or `mesh_`.
4. The frontend fetches from `/api/*` through the existing dev proxy, so a new
   route works in both the browser and the desktop build.

## Migration risk

| Risk | Control |
| --- | --- |
| A migration changes an existing table | Only `create table if not exists` and `create index if not exists`; review each file |
| A migration runs twice | `stox_migrations` stores a checksum, and a repeat is skipped |
| A node has no database yet | The node creates its own tables on first start; the UI names missing settings |
| Existing data is lost | No `drop`, `delete` or column rewrite in any migration |
