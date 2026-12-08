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

> Stock adjustments are **review-only**. The application prepares workbooks and TXT files; it never
> posts movements back into iTrade.

---

## Architecture

```
                      ┌──────────────────────────────────────────┐
  Browser  ──────────▶│  Next.js service (repo root)             │
                      │  App Router UI · /blob/upload route      │
                      └───────────────┬──────────────────────────┘
                                      │  /api/*  (Vercel Services rewrite)
                      ┌───────────────▼──────────────────────────┐
                      │  FastAPI service (backend/)              │
                      │  converters · matching · templates       │
                      └───────┬───────────────────────┬──────────┘
                              │                       │
                    ┌─────────▼────────┐     ┌────────▼─────────┐
                    │  MongoDB Atlas   │     │  Vercel Blob     │
                    │  archive/settings│     │  (private files) │
                    └──────────────────┘     └──────────────────┘
```

Large files never pass through a function body. The browser asks `/blob/upload` for a short-lived,
path-scoped private PUT URL, uploads directly to Vercel Blob, then sends only the pathname to FastAPI.

### Request routing (`vercel.json`)

| Path | Service |
| --- | --- |
| `/api/*` | FastAPI (`backend/`) |
| `/blob/*` | Next.js route handler for upload authorization |
| everything else | Next.js |

---

## Repository layout

```
app/                      Next.js App Router (layout, page, globals.css, blob/upload route)
components/               Workspace screens
  ui/                     shadcn/ui primitives (generated, checked in)
  ui-kit.tsx              Shared page header, stat cards, notices, file drops, JSON editor
lib/                      API client, blob upload client, cn() helper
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
| `@vercel/blob` | Signed private upload URLs |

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
| `BLOB_READ_WRITE_TOKEN` | Next.js + FastAPI | yes for file workflows | Provided automatically when a Vercel Blob store is connected to the project. |
| `PYTHON_API_URL` | Next.js | local only | Backend origin used by the development proxy. |

Copy `.env.example` to `.env.local` and fill in the values. Secrets are read on the server only;
the browser never receives the Blob token or the Mongo URI.

---

## Deploying to Vercel

1. **Create a private Blob store** in Vercel and connect it to the project, so both services receive
   `BLOB_READ_WRITE_TOKEN`.
2. **Import the repository** as one project. Framework preset: **Services**. Root directory: `/`.
   `vercel.json` already declares the two services and the rewrites.
3. **Set environment variables** for Preview and Production: `MONGODB_URI`, `MONGODB_DATABASE`.
   Use a separate database for Preview so test runs cannot touch production records.
4. **Deploy.** The Next.js service builds from the repository root; the FastAPI service builds from
   `backend/` with entrypoint `index:app`.
5. **Smoke-test** `/api/health`, a PDF conversion, one negative-stock analysis and an archive load.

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
| POST | `/converters/pdf` · `/converters/pdf/blob` | PDF to Excel (direct upload / private Blob pathname) |
| POST | `/converters/image/analyze` · `/converters/image/blob/analyze` | Image OCR to rows |
| POST | `/converters/image` · `/converters/image/export` | Image to XLSX / multi-format export |
| POST | `/audit/master` · `/audit/master/blob` · `/audit/export` | Masterlist audit and export |
| POST | `/matching/breaks` · `/matching/swaps` | Matching over generated data |
| POST | `/negative-stock/analyze` · `/negative-stock/analyze/blob` | Negative-stock analysis |
| POST | `/negative-stock/verification` · `/verification/import` · `/verification/apply` | Staff verification round-trip |
| POST | `/negative-stock/manual-pair` · `/negative-stock/build` | Manual pairs and adjustment ZIP |
| POST | `/item-templates/pdf` · `/item-templates/save` | Request PDF generation and archiving |
| GET/DELETE | `/item-templates` · `/item-templates/{id}` · `/item-templates/{id}/pdf` | Saved requests |
| POST | `/layouts/scan` · `/layouts/scan/blob` · `/layouts/fill` · `/layouts/fill/blob` | Template scanning and filling |
| GET/POST/DELETE | `/layouts/saved` · `/layouts/saved/{kind}` · `/layouts/fill/saved/{kind}` | Saved layouts |
| GET/PUT | `/settings` · `/settings/storage` · `/settings/prune` | Settings, storage and retention |
| GET | `/archive/sessions` · `/archive/snapshots` · `/archive/runs` · `/archive/batches` | Archive listings |
| GET/DELETE | `/archive/{collection}/{id}` · `/archive/batches/{id}/files/{name}` | Archive records and files |
| POST | `/blob/upload` (Next.js route) | Issue a signed private upload URL |

Errors are returned as `{"detail": "..."}`; the frontend surfaces that message directly.

---

## Security and limits

- **This deployment is unauthenticated.** Anyone with the URL can call the API and process files.
  Put Vercel Deployment Protection (or application authentication) in front of it before connecting
  confidential supplier or inventory data.
- Blob storage is **private**: object URLs are not public, and upload grants are scoped to one PUT,
  one content type, one pathname, a 15-minute expiry and 50 MB.
- Uploads through the Next.js route are limited to the file types listed above; the FastAPI direct
  upload routes cap at 4 MB (use the Blob path for anything larger).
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
| `Could not authorize private upload` | Blob store not connected to the project, or `BLOB_READ_WRITE_TOKEN` absent. |
| `OCR failed` / RapidOCR unavailable | OCR wheels did not install for the Python runtime; check the service build log. |
| Empty workbook on template fill | The scanned layout mapping points at the wrong sheet or start row — edit the layout JSON and refill. |

---

## License

Internal tooling. Not published for redistribution.
