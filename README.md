# STK-ADJ

Inventory operations workspace for iTrade stock: convert supplier documents, audit the item
masterlist, prepare negative-stock adjustments and keep an archive of everything that was generated.

The application is a single Vercel project built from two services:

- a **Next.js 16 / React 19** frontend (App Router, TypeScript, Tailwind CSS v4, shadcn/ui), and
- a **FastAPI** backend (Python 3.12) that holds the processing engines and the MongoDB archive.

There is no Streamlit runtime, no session cookie and no PIN gate left in the codebase — every screen
is served by Next.js and every API route by the FastAPI service.

---

## Modules

| Module | What it does |
| --- | --- |
| **PDF to Excel** | Extracts invoice tables, barcodes and text from supplier PDFs, reconciles invoice totals, falls back to local OCR for scanned pages, and returns a ZIP with the invoice workbook, iTrade import TXT, CSV and per-table exports. |
| **Image to Excel** | Runs local RapidOCR on screenshots and photographs, rebuilds visual rows, lets you edit the grid, then exports XLSX, CSV, TSV and raw text. |
| **Negative stock** | Matches negative-stock lines against the masterlist, proposes conservative outer/single break pairs, produces a staff verification workbook, imports the completed verification, and builds adjustment workbooks plus iTrade TXT files. |
| **Master audit** | Audits the masterlist for negative stock, below-cost pricing, missing cost/price data and duplicate barcodes, with editable column mapping and Excel export. |
| **Item templates** | Builds item creation, activation and description-change request PDFs in the existing approval formats, and archives each saved request. |
| **Custom layouts** | Scans an uploaded XLSX/XLSM template, stores its field mapping, and fills it while preserving the original workbook styling. |
| **Archive & history** | Browses saved analysis sessions, snapshots, matching runs and generated batches, restores sessions back into the negative-stock workspace, and downloads archived files. |
| **Settings** | Edits the stored application settings document and shows MongoDB collection counts, retention status and pruning. |
| **Item master** | Imports the masterlist (CSV, TSV, XLSX, XLS), maps columns, keeps one live catalogue in the browser, edits items inline or in bulk, values stock, and exports CSV or XLSX. Product images come from Open Food Facts. |
| **Image fixer** | Finds a pack shot for each item: web image search with a confidence score, barcode lookup, pasted link, clear or replace, bulk fetch for missing images, and an image report. Every change is audited. |
| **Product detail** | Opens from Item master or Image fixer: pricing intelligence with the category rule and a recommended price, market position, stock and demand, replenishment, image source and item activity. |
| **Item fixer** | Clears missing cost and price, fixes negative stock, breaks outers, merges duplicate barcodes and similar names, repairs packaging conversion, and links extra barcodes with a unit and a conversion factor. |
| **Repricer** | Applies a GP target, floor, ceiling and competitor strategy per category, simulates price points with rounding and guardrails, and sends price moves to approval. |
| **Risk analyser** | Scores pricing, inventory, expiry, purchasing and sales risk with evidence, money at stake and a corrective action, and exports the register. |
| **Order creator** | Builds replenishment from daily sales, lead time, safety days, open PO, MOQ and pack size, and submits a draft purchase order for approval. |
| **Promotion hub** | Simulates percentage, fixed, bundle and buy-X-get-Y promotions on incremental gross profit, with below-cost and stock-shortfall checks. |
| **Reports** | Category valuation, margin bands, risk distribution, top stock value, supplier and governance counts, ready to export. |
| **Approvals** | Holds price changes, merges, stock corrections, bundle breaks, purchase orders and promotions until an approver applies them, and keeps the audit trail. |
| **Administration** | Sets the role and approval rights, tunes low-margin, expiry, cover and lead-time thresholds, and backs up, restores or clears the workspace. |
| **AI workspace** | Answers questions from a compact snapshot of the catalogue. It reads only and never writes. |
| **Item intelligence** | Reads the Supabase product master: every barcode and unit, conversion factor, branch price, branch cost, stock per branch and the data gaps for each item. Server-side search and paging. |
| **Stock movements** | Reads `stox_movements`: GRN, sales, sales and purchase returns, adjustments, transfers and damages, in base units, with totals by type and branch. |
| **Reconciliation** | Computes opening + stock in − stock out, compares it with the actual closing snapshot, and saves the run. A line stays `incomplete` when a snapshot or a transaction is missing. |
| **Exceptions** | Finds negative stock, duplicate and missing transactions, missing item mappings, wrong unit conversions, unexplained variances, sales below cost and branch disagreements. |
| **Data quality** | Finds missing master data, invalid barcodes, missing units, invalid prices, transactions without a document reference and incomplete snapshots. |
| **Stock reports** | Daily and historical reconciliation, item discrepancies, branch comparison, negative stock, cost anomalies and data quality, with a CSV export. |
| **System health** | Shows Supabase sync, the last ingest run, data completeness, open findings and the last saved reconciliation. It also applies the Stox migration. |
| **Procurement** | Keeps suppliers, raises a purchase order, records the goods receipt and the supplier invoice, then runs the three-way match between order, receipt and invoice. |
| **Warehouse** | Keeps the physical record: bins per branch, put-away from each goods receipt line, bin counts with expected and variance, and returns to the supplier. |
| **Finance** | Lists supplier invoices and payments, shows the open balance and writes double-entry ledger lines for every receipt, invoice and payment. |
| **Accounting control** | Holds the chart of accounts that governs every posting, the balance of each account and the month lock that refuses a late entry. |
| **Production** | Saves bills of materials and production orders, and records planned against produced quantity. |
| **Assets** | Keeps the asset register and posts straight-line depreciation once per month to the ledger. |
| **People** | Keeps the employee register and the leave register with an overlap check and a decision. |
| **Customers** | Keeps customer records and an append-only log of notes, calls, visits, emails, meetings and complaints. |
| **Head office** | Reads only the documents that each outlet replicated to this node, with data freshness, a late-outlet warning and conflicts by document version. |
| **Users & access** | Creates local accounts with a salted password hash, signs in for 12 hours and gives each user one of four roles. |

> Stock adjustments are **review-only**. The application prepares workbooks and TXT files; it never
> posts movements back into iTrade.

The item master saves to PostgreSQL (Supabase) when a connection string is set, so every PC sees the same
items. Paste the string on the **Database** page (Supabase: Connect, then Session pooler); it is kept on
the PC in `~/.stk-adj/database.json`. The table is created on the first save: `items (id text primary key,
data jsonb, updated_at timestamptz)`.

### Inventory intelligence tables

The Stock modules read these tables in the Supabase project. `backend/migrations/001_inventory_intelligence.sql`
creates them; **System health → Apply Stox migration** (or `python -m backend.core.migrate`) runs it, and each
file is applied once and recorded in `stox_migrations`. Every statement is additive, so an existing table
and its rows are never dropped or rewritten.

| Table | Written by | Purpose |
| --- | --- | --- |
| `stox_movements` | 2 AM ingestion agent | One row per iTrade transaction line, already in base units |
| `stox_stock_snapshots` | 2 AM ingestion agent | Closing stock per item, branch and day |
| `stox_branch_prices` | 2 AM ingestion agent | Branch selling price and cost |
| `stox_ingest_runs` | 2 AM ingestion agent | One row per run: status, rows read, rows written, message |
| `stox_reconciliation_runs` · `stox_reconciliation_lines` | STOX | Saved reconciliation results |
| `stox_issues` | STOX | Exception and data-quality findings |

### Procurement and finance tables

`backend/migrations/003_erp.sql` adds the ERP tables. It is additive and is applied once by the same
migration runner. A write needs a signed-in user after the first account exists; reads stay open on the
local node.

| Table | Purpose |
| --- | --- |
| `stox_suppliers` | Supplier master: code, terms, lead time |
| `stox_purchase_orders` · `stox_po_lines` | Order header and lines, with received quantity |
| `stox_grns` · `stox_grn_lines` | Goods receipt header and lines |
| `stox_supplier_invoices` · `stox_invoice_lines` | Supplier invoice header and lines |
| `stox_match_results` | One row per line: matched, variance or incomplete, with the reason |
| `stox_payments` | Payment against a supplier invoice |
| `stox_ledger` | Double-entry lines for a receipt, invoice or payment |
| `stox_users` · `stox_sessions` | Local accounts and 12-hour sessions |
| `stox_audit` | Who changed what, with the entity and its id |

### Warehouse, accounting and enterprise tables

`backend/migrations/004_erp_ops.sql` adds these tables with the same additive runner.

| Table | Purpose |
| --- | --- |
| `stox_bins` | Bin code, branch and kind |
| `stox_putaway` | Quantity of a receipt line placed in a bin |
| `stox_stock_counts` · `stox_count_lines` | Bin count header and expected, counted and variance per item |
| `stox_supplier_returns` · `stox_return_lines` | Return to a supplier against a receipt |
| `stox_accounts` | Chart of accounts: code, name and kind |
| `stox_periods` | A locked month; a posting inside it is refused |
| `stox_employees` · `stox_leave` | Staff register and leave requests |
| `stox_boms` · `stox_bom_lines` | Bill of materials and its components |
| `stox_production_orders` | Planned and produced quantity per order |
| `stox_assets` · `stox_depreciation` | Asset register and one depreciation row per asset and month |
| `stox_customers` · `stox_crm_activities` | Customer records and the activity log |

The master data stays in the existing `products`, `product_identifiers` and `outlets` tables. STOX never
connects to iTrade and never writes to a source table, so a finding is always traceable to the table it came
from. Verified transaction types: `GRN`, `SALES`, `SALES_RETURN`, `PURCHASE_RETURN`, `TRANSFER_IN`,
`TRANSFER_OUT`, `ADJUSTMENT_POS`, `ADJUSTMENT_NEG`, `DAMAGE`. Any other type is reported under data quality
and left out of the expected closing stock.

Expected closing = opening + GRN + sales returns + transfer receipts + positive adjustments − sales −
purchase returns − transfer issues − damages − negative adjustments. Variance = actual closing − expected
closing. When the opening snapshot, the closing snapshot or the transactions for the day are missing, the
line is marked `incomplete`, not a confirmed discrepancy.

Category rules, approvals, the audit trail, the role and the analysis thresholds stay in browser
`localStorage` under `stk-adj.catalogue.v1`, and so do the items when no database is set. Use
**Administration → Backup** to export a snapshot and **Restore** to load one.

The AI workspace uses any OpenAI-compatible endpoint. Set `OPENAI_API_KEY` for a cloud model, or run a
local model with no key: `OPENAI_BASE_URL=http://127.0.0.1:11434/v1` and `OPENAI_MODEL=llama3.2` (Ollama).

---

## Architecture

```
                      ┌──────────────────────────────────────────┐
  Browser  ──────────▶│  Next.js service (repo root)             │
                      │  App Router UI                           │
                      └───────────────┬──────────────────────────┘
                                      │  /api/*  (file bytes in the request)
                      ┌───────────────▼──────────────────────────┐
                      │  FastAPI service (backend/)              │
                      │  converters · matching · templates       │
                      └───────────────┬──────────────────────────┘
                                      │
                            ┌─────────▼──────────┐
                            │  MongoDB archive   │
                            │  settings·layouts  │
                            └────────────────────┘
```

There is no cloud object storage. The browser holds the user's file, sends it with the API request,
and no server-side copy is kept. The desktop build points at the local FastAPI service, so file work
runs fully offline.

### Request routing (`vercel.json`)

| Path | Service |
| --- | --- |
| `/api/*` | FastAPI (`backend/`) |
| everything else | Next.js |

### Distributed outlet network

Every outlet and head office runs the same STOX build with its own database. Nodes
replicate immutable, signed business events directly to authorized peers, through a
relay when a direct link is down, and catch up from any peer that holds the history.
Head office is another full node; it is not required for local work.

| Table | Purpose |
| --- | --- |
| `mesh_events` | Immutable event log, unique per origin node and sequence |
| `mesh_outbox` | One row per event and destination: `pending` → `acked` |
| `mesh_inbox` | Accepted event ids, used for deduplication |
| `mesh_peers` | Authorized peers, with allowed entities and event types |
| `mesh_rejects` | Every refused envelope, with the reason |
| `mesh_node` | This node's id, kind and name |

`backend/migrations/002_mesh.sql` creates them; every statement is additive. The
acceptance test runs four outlets, one head office and a cloud relay, each with its
own database, and checks all fourteen specification points:

```bash
.venv/Scripts/python.exe scripts/mesh_acceptance.py
.venv/Scripts/python.exe scripts/mesh_acceptance.py --postgres-uri-template "postgresql://user:pw@host:5432/stox_{node}"
```

### Node transport and the Node & sync screen

`backend/core/mesh_http.py` carries the signed envelopes between machines. Each
node is set up from the environment (`STOX_NODE_ID`, `STOX_NODE_DATABASE`,
`STOX_MESH_KEY`, `STOX_PEERS`, see `.env.example`). Every peer request is signed
and time-limited; a bad signature, an old request or an unlisted node is refused.

The **Node & sync** screen (System group) shows this node, its peers, what each
peer has acknowledged, what is still pending, data freshness, conflicts and
refused envelopes. It sends pending events and recovers missing ones. When the
node settings are missing it names them and sends nothing.

```bash
.venv/Scripts/python.exe scripts/mesh_http_acceptance.py
```

That run starts three separate FastAPI processes with three separate databases
(outlet A, outlet B, relay R) and talks to them only over HTTP. Last result: 9/9.

See `docs/DISTRIBUTED-ARCHITECTURE.md` for the delivery rules and the remaining gaps.

---

## Repository layout

```
app/                      Next.js App Router (layout, page, globals.css)
components/               Workspace screens
  ui/                     shadcn/ui primitives (generated, checked in)
  ui-kit.tsx              Shared page header, stat cards, notices, file drops, JSON editor
lib/                      API client, local upload helpers, cn() helper
backend/
  index.py                FastAPI app and every /api route
  core/                   Processing engines (pure Python, no UI framework)
  requirements.txt        Python dependencies
  vercel.json             Function duration settings
tests/                    pytest regression tests (matcher + API contract)
vercel.json               Vercel Services definition and rewrites
components.json           shadcn/ui configuration
```

### Frontend stack

| Package | Purpose |
| --- | --- |
| `next` 16 (App Router) | Routing, server rendering, route handler for blob authorization |
| `react` / `react-dom` 19 | UI runtime |
| `tailwindcss` 4 + `@tailwindcss/postcss` | Styling (CSS-first configuration in `app/globals.css`) |
| `shadcn/ui` (new-york, radix) | Component primitives in `components/ui` |
| `radix-ui` | Accessible primitives behind the shadcn components |
| `lucide-react` | Icons |
| `sonner` | Toast notifications |
| `class-variance-authority`, `clsx`, `tailwind-merge` | Variant styling and class merging |

### Backend engines (`backend/core`)

| Module | Responsibility |
| --- | --- |
| `pdf_pipeline.py` | PDF text/table extraction, invoice reconciliation, OCR fallback |
| `image_pipeline.py` | RapidOCR engine, visual-row reconstruction, XLSX generation |
| `negative_stock.py` | Masterlist/report loading, matching, verification, adjustment workbooks |
| `matching_engine.py` | Standalone conservative matcher and wrong-sale swap detection |
| `master_audit.py` | Masterlist audit rules and formatted XLSX export |
| `item_templates.py` | ReportLab request PDFs (creation, activation, description) |
| `xlsx_template.py` | Template scanning and style-preserving fill |
| `mongo_store.py` | MongoDB archive, settings, templates and retention |
| `catalogue.py` | Masterlist parsing, workbook export and Open Food Facts image lookup |
| `mesh.py` | Distributed node sync: signed event log, per-destination outbox, deduplication, peer permissions, relay and recovery |

---

## Local development

**Prerequisites:** Node.js 20+ (Node 22/24 recommended), **Python 3.12**, and—optionally—MongoDB Atlas
or a local MongoDB URI.

> Python 3.12 is required, not just recommended. Newer interpreters (3.13+, and 3.15 today) have no
> prebuilt `pandas`/`onnxruntime`/`rapidocr` wheels for the pinned versions, so `pip install` falls
> back to a source build and fails without a C toolchain. `backend/.python-version` and Vercel both
> use 3.12.

### One command (recommended, works in cmd)

Double-click `dev.cmd`, or from the project folder:

```bat
dev.cmd
```

It does the local setup and runs both services in one console:

- reuses `.venv`, or creates it with Python 3.12 (`py -3.12`, then `uv` if available),
- installs `backend/requirements-dev.txt` only when the imports are missing,
- creates `.env.local` with `PYTHON_API_URL=http://127.0.0.1:8000` when it does not exist,
- runs `npm install` only when `node_modules` is missing,
- starts FastAPI on `:8000` and Next.js on `:3000`,
- stops both on Ctrl+C, and refuses to start if either port is already taken.

```bat
dev.cmd api           REM FastAPI only
dev.cmd web           REM Next.js only
set API_PORT=8001 && dev.cmd
npm run dev:all       REM same launcher, via npm
```

`dev.cmd` and `scripts/dev.mjs` are **local-only**. Vercel never executes them — it runs
`next build` for the frontend and `backend/index.py` for the API — so the script cannot affect an
online deployment. Once the environment exists, it also runs without network access.

### 1. Frontend (manually)

```bash
npm install
npm run dev          # http://127.0.0.1:3000
```

### 2. Backend (manually)

Windows (PowerShell / cmd / Git Bash):

```bash
py -3.12 -m venv .venv
.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
```

macOS / Linux:

```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

Run the API from the repository root so `backend.index` resolves:

```bash
.venv/Scripts/python.exe -m uvicorn backend.index:app --reload --port 8000   # Windows
.venv/bin/python -m uvicorn backend.index:app --reload --port 8000           # macOS / Linux
```

No local 3.12 yet? [`uv`](https://docs.astral.sh/uv/) can provision one into the project without
changing your system Python:

```bash
pip install uv
uv venv --python 3.12 .venv && uv pip install -r backend/requirements-dev.txt
```

### 3. Backend checks

```bash
.venv/Scripts/python.exe -m pytest -q      # 17 tests: matcher rules + HTTP contract
```

`backend/requirements-dev.txt` adds `uvicorn`, `pytest` and `httpx` on top of the runtime
requirements; the Vercel function only installs `backend/requirements.txt`.

Health check once the API is up:

```bash
curl http://127.0.0.1:8000/api/health
# {"ok":true,"service":"stk-adj-api","version":"2.0.0","database":"not_configured"}
```

`database` is `not_configured` until `MONGODB_URI` is set; every processing tool still works.

### 4. Connect them

Create `.env.local` at the repository root (already created if you ran the setup above):

```dotenv
PYTHON_API_URL=http://127.0.0.1:8000
```

In development only, `next.config.ts` proxies `/api/*` to that origin, so the browser keeps calling
same-origin `/api` paths and no CORS setup is needed. Restart `npm run dev` after creating or
changing `.env.local`, then the header badge should read **API online**.

On Vercel the same paths are routed by `vercel.json` instead, and `PYTHON_API_URL` is not used.

### Environment variables

| Variable | Used by | Required | Notes |
| --- | --- | --- | --- |
| `MONGODB_URI` | FastAPI | yes for archive/settings | `mongodb+srv://…` connection string. Without it, archive, settings, saved templates and layouts return `503`. |
| `MONGODB_DATABASE` | FastAPI | no | Defaults to `stockadj`. |
| `PYTHON_API_URL` | Next.js | local only | Backend origin used by the development proxy. |

Copy `.env.example` to `.env.local` and fill in the values. Secrets are read on the server only;
the browser never receives the Blob token or the Mongo URI.

---

## Deploying to Vercel

1. **Import the repository** as one project. Framework preset: **Services**. Root directory: `/`.
   `vercel.json` already declares the two services and the rewrites.
2. **Set environment variables** for Preview and Production: `MONGODB_URI`, `MONGODB_DATABASE`.
   Use a separate database for Preview so test runs cannot touch production records.
3. **Deploy.** The Next.js service builds from the repository root; the FastAPI service builds from
   `backend/` with entrypoint `index:app`.
4. **Smoke-test** `/api/health`, a PDF conversion, one negative-stock analysis and an archive load.

### Build and quality gates

```bash
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm run build        # next build
pytest -q            # backend tests (needs Python dependencies)
```

Vercel runs `next build` for the frontend; the Python service installs `backend/requirements.txt`.

---

## API reference

All routes are prefixed with `/api`.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/health` | Service status and MongoDB connectivity |
| POST | `/converters/pdf` | PDF to Excel (file sent in the request); returns the ZIP and a result token |
| GET | `/converters/pdf/result/{token}` · `/result/{token}/download` | File list, preview rows and one-file download |
| POST | `/converters/image/analyze` · `/text/analyze` | Image OCR or pasted text to rows |
| POST | `/converters/image` · `/converters/image/export` | Image to XLSX, CSV, TXT, raw text or ZIP |
| POST | `/audit/master` · `/audit/export` | Masterlist audit and export |
| POST | `/matching/breaks` · `/matching/swaps` | Matching over generated data |
| POST | `/negative-stock/analyze` | Negative-stock analysis |
| POST | `/negative-stock/verification` · `/verification/import` · `/verification/apply` | Staff verification round-trip |
| POST | `/negative-stock/manual-pair` · `/negative-stock/build` | Manual pairs and adjustment ZIP |
| POST | `/item-templates/pdf` · `/item-templates/save` | Request PDF generation and archiving |
| GET/DELETE | `/item-templates` · `/item-templates/{id}` · `/item-templates/{id}/pdf` | Saved requests |
| POST | `/layouts/scan` · `/layouts/fill` · `/layouts/save` | Template scanning and filling |
| GET/POST/DELETE | `/layouts/saved` · `/layouts/saved/{kind}` · `/layouts/fill/saved/{kind}` | Saved layouts |
| GET/PUT | `/settings` · `/settings/storage` · `/settings/prune` | Settings, storage and retention |
| GET | `/archive/sessions` · `/archive/snapshots` · `/archive/runs` · `/archive/batches` | Archive listings |
| GET/DELETE | `/archive/{collection}/{id}` · `/archive/batches/{id}/files/{name}` | Archive records and files |
| GET | `/intel/status` · `/intel/branches` · `/intel/verified-types` | Source table state, branches, verified transaction types |
| POST | `/intel/migrate` | Apply the Stox migrations, once each |
| GET | `/intel/items` · `/intel/barcodes` · `/intel/items/{item_key}` | Item list, barcode explorer, one full profile |
| GET | `/intel/movements` | Movement history, paged and filtered |
| GET/POST | `/intel/reconciliation` · `/intel/reconciliation/run` | Preview a day, then save the run |
| GET | `/intel/reconciliation/runs` · `/intel/reconciliation/runs/{run_id}` | Saved runs and their lines |
| POST | `/intel/detect` | Rebuild the exception and data-quality findings |
| GET | `/intel/issues` · `/intel/report` | Findings and the seven stock reports |

Errors are returned as `{"detail": "..."}`; the frontend surfaces that message directly.

---

## Security and limits

- **This deployment is unauthenticated.** Anyone with the URL can call the API and process files.
  Put Vercel Deployment Protection (or application authentication) in front of it before connecting
  confidential supplier or inventory data.
- There is **no cloud object storage**. Every upload goes straight to FastAPI in the request and is
  capped at 50 MB. Vercel-hosted functions reject request bodies above their platform limit (about
  4.5 MB), so run the desktop build against the local FastAPI service for large supplier files.
- The FastAPI service runs as a function with a 300-second ceiling and must stay under Vercel's
  bundle size limit. Longer jobs need a queue and worker rather than a request-scoped function.
- MongoDB is optional. Without it the processing tools still work; archive, settings, saved templates
  and saved layouts return `503` and the UI explains why.

---

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `API offline` badge | Backend service failed to build, or `/api/health` is unreachable. Check the Vercel function logs. |
| `503` on archive/settings | `MONGODB_URI` missing, or the cluster is unreachable from the function region. |
| `413` on a large upload | The hosted API rejected a request body above its platform limit. Use the local FastAPI service for large files. |
| `OCR failed` / RapidOCR unavailable | OCR wheels did not install for the Python runtime; check the service build log. |
| Empty workbook on template fill | The scanned layout mapping points at the wrong sheet or start row — edit the layout JSON and refill. |

---

## License

Internal tooling. Not published for redistribution.
