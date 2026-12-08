# STK-ADJ Streamlit → Vercel Migration

## Non-negotiable requirement

The migration is not complete until every current user workflow, calculation, validation, export, saved record, and restoration path has an equivalent web implementation and passes parity tests. The Streamlit application on `main` remains the fallback until the Vercel version is accepted.

## Repository audit

Audited source branch: `main`  
Migration branch: `vercel-port`  
Audited entry point: `app.py`

Important observation: the current checked-in `app.py` renders only two tabs:
- PDF to Excel (`views/pdf_tools.py`)
- Image to Excel (`views/image_tools.py`)

The repository also contains substantial stock-adjustment, audit, templates, history, and settings modules. They are documented below as repository capabilities, but they are not currently imported by `app.py`. The migration must not silently omit them; confirm whether they are intended product surfaces and include them in the new navigation.

## Feature parity register

| Capability | Source | Parity requirements | Status |
|---|---|---|---|
| PDF to Excel | `views/pdf_tools.py` | Multi-file upload, PDF selection, invoice parsing, table extraction, text extraction, OCR fallback, preview, regex/barcode search, Excel export and skipped-row diagnostics | Partial — original helper pipeline and ZIP exports ported; golden invoice/table/OCR parity not yet tested |
| Image to Excel | `views/image_tools.py` | Image upload, OCR extraction, selectable extraction mode, editable grid, XLSX export, raw OCR export | Partial — original visual OCR and editable export UI ported; golden image parity not yet tested |
| Negative-stock import | `views/negative_stock.py` | Master CSV and negative report XLSX/XLS upload, sheet/header detection, manual column mapping, barcode normalization and duplicate detection | Partial — original parsers and private uploads ported; mapping and malformed-file parity pending |
| Negative-stock overview | `views/negative_stock.py` | KPIs, group/category totals, all chart modes, linked category/item exploration, dead barcode and duplicate barcode diagnostics | Partial — KPIs and category value chart ported; linked/bar/line/area/Pareto/donut modes pending |
| Matching engine | `matching_engine.py` | Conservative bundle-break and wrong-sale matching, thresholds, class/brand/size/variant gates, cost-drift checks, manual-review and skipped-combo output | Core preserved; web candidate review and APIs partially ported |
| Candidate review | `views/negative_stock.py` | Candidate filtering, selection/use toggles, value thresholds, dropped-pair review, batch operations | Partial — selection, search and category filters ported; notes, thresholds and dropped-pair detail pending |
| Staff verification | `views/negative_stock.py` | Per-section verification workbook, serial/quantity parsing, re-import signed workbook, candidate state update | Partial — original workbook generation and re-import candidate updates ported; full staff workbook round-trip tests pending |
| Adjustment sheet generation | `views/negative_stock.py` | One or many sheets, configurable pairs per sheet, remarks/signatories, XLSX output, preview, serial numbering | Partial — original workbook and TXT generators exposed; workbook parity and edge cases pending |
| iTrade bulk import | `views/negative_stock.py` | Exact prefix,barcode,cost,quantity text format; quantity conversion; costs to 7 decimals; net-zero validation; copy/download | Partial — original TXT generation is included in ZIP; exact seven-decimal/net-zero regression tests pending |
| Manual pair | `views/negative_stock.py` | Add/remove manual barcode pairs and include them in build flow | Partial — validated barcode pair API/UI ported; remove/edit and exception cases pending |
| Negative-stock archive | `views/negative_stock.py`, `views/history.py` | Saved sessions, snapshots, matching runs, batches, restore into workspace, file re-download and delete | Partial — session/run/snapshot/batch listing, session/run restore, batch download/delete and retention APIs ported; full snapshot restore/search pending |
| Master audit | `views/master_audit.py` | CSV import/mapping, overview, negative, below-cost, data issues, healthy and all-items tables, filters, reports | Partial — classifications, mapping, filters and Excel export ported; compare against original audit outputs |
| Item request sheets | `views/templates.py`, `item_templates.py` | Creation, activation, description update; GP% calculation; warnings; reference numbering; PDF generation; save/reopen/edit/delete | Partial — PDF generation, reference numbering and saved-template CRUD ported; full field/format parity pending |
| Uploaded Excel layouts | `views/templates.py`, `xlsx_template.py` | Template upload, workbook/sheet selection, automatic detection, manual field mapping, capacity/ruling detection, sample test, fill, formatting and PDF conversion | Partial — scan/fill and saved-layout CRUD ported; visual mapping, sample validation and PDF conversion pending |
| Settings | `views/settings.py`, `mongo_store.py` | Store health/diagnostics, retention, pruning, autosave switches, signatory/default values and matching thresholds | Partial — settings JSON, storage diagnostics and pruning ported; verify every original setting/default. PIN controls were removed with authentication |
| Authentication | `auth.py` | PIN validation, configured DB/secrets PIN priority, attempt limit, authenticated session and sign-out | Removed by explicit product decision — application and API are public; do not treat this deployment as private |
| Persistence compatibility | `mongo_store.py` | Preserve existing MongoDB database/collections and records: settings, sessions, snapshots, runs, batches, templates, layouts, binary files and reference counter | Partial — original MongoDB store and collections retained; staging-database compatibility test pending |
| Excel template engine | `xlsx_template.py` | Keep barcode text formatting, formulas, row insertion, merged cells, styles, print areas and page setup | Core preserved; web integration partially ported |
| Item sheet PDF engine | `item_templates.py` | Keep layouts, GP%/warning rules, signatures and printable output | Core preserved; web integration partially ported |

## Business rules that must not change

1. Never auto-post inventory adjustments. Suggestions remain reviewable and staff-confirmed.
2. Do not weaken matching gates. Shared-word similarity alone must never create a match; mismatched product size, class, brand, model, variants, sets or combos must remain blocked or sent to manual review as appropriate.
3. Preserve the exact iTrade import format: `PREFIX,BARCODE,COST,QUANTITY`, no header or quotes. Outer quantity is negative, single quantity positive, and conversion must net to zero.
4. Preserve cost precision (up to 7 decimals) and barcode text handling (including leading zeros).
5. Preserve GP% as `(RSP - COST) / RSP * 100` using raw values, without VAT adjustment.
6. Preserve warnings that do not block valid item-sheet generation, and block invalid uploaded-template mappings that could write values into the wrong columns.
7. Never lose archived batches, uploaded templates, settings, snapshots, sessions, run candidates or saved binary files during deployment.
8. Never rely on process memory or local temporary filesystem for durable state. A Vercel request may execute on a different instance.

## Target architecture

- Frontend: Next.js + TypeScript + Tailwind, deployed to Vercel.
- Frontend deployment: Next.js Vercel project at the repository root.
- Deployment: one Vercel Services project with a Next.js frontend service and FastAPI/Python 3.12 backend service.
- Routing: `/api/*` to FastAPI, `/blob/*` to the Next.js upload-grant handler, and remaining routes to Next.js.
- Durable data: existing MongoDB Atlas database, preserving collection names and document compatibility.
- Durable file storage: preserve existing MongoDB binary records; use short-lived signed URLs for direct private Vercel Blob uploads. The upload-grant route is public and rate limiting/abuse controls remain a production task.
- Long-running/large processing: Vercel Functions are request-driven and configured to 300 seconds for this backend. Jobs exceeding the plan limit require a durable queue/worker; do not run an infinite loop in a normal Function.
- Secrets: Vercel environment variables, never committed credentials or fallback production PINs.

## Migration stages and release gates

### Stage 0 — audit and safety
- [x] Read repository tree and identify source modules.
- [x] Create isolated `vercel-port` branch from `main`.
- [x] Inventory visible and repository-resident feature surfaces.
- [ ] Confirm intended status of repository-resident pages not imported by current `app.py`.
- [ ] Establish baseline sample files and golden outputs for each workflow.

### Stage 1 — platform foundation
- [x] Next.js application shell and navigation.
- [x] FastAPI API shell and health endpoint.
- [x] Authentication removed by explicit product decision; application and API are public.
- [ ] MongoDB adapter with compatibility tests against existing data.
- [x] Authenticated private Blob uploads and MongoDB-backed generated-file archive APIs.
- [ ] CI, type checks, Python tests and deployment preview.

### Stage 2 — document converters
- [ ] PDF extraction / invoice / tables / OCR / Excel export parity.
- [ ] Image OCR / editable results / Excel and raw-text export parity.
- [ ] Test large, multi-page, rotated, scanned and malformed documents.
- [ ] Package OCR dependencies within deployment limits or route them to a worker.

### Stage 3 — inventory workflows
- [ ] Masterlist and negative-report parsers and column-mapping UX.
- [ ] Overview visualizations and diagnostics.
- [ ] Candidate matching and review.
- [ ] Verification workbook round trip.
- [ ] Adjustment sheets and iTrade TXT exports.
- [ ] Manual pairing and candidate/archive restoration.

### Stage 4 — audit and item templates
- [ ] Master audit all tabs, filters and reports.
- [ ] Creation / activation / description request sheets.
- [ ] Saved item templates and edit/reissue workflow.
- [ ] Uploaded Excel template scanning, mapping and fill.
- [ ] PDF conversion for uploaded workbooks; LibreOffice requires a suitable worker/container, not an assumption that it exists in a Vercel Function.

### Stage 5 — settings, history and cutover
- [ ] History and archive operations, including delete and restore.
- [ ] Settings, retention/pruning and defaults; PIN management is intentionally out of scope while the app is public.
- [ ] Backward compatibility test with a copy of the current MongoDB database.
- [ ] End-to-end parity test for every row in this register.
- [ ] Verify Vercel deployment and all exports with real sample files.
- [ ] Only then designate Vercel as primary; keep Streamlit rollback available.

## Acceptance criteria

The port is accepted only when:
- every feature row above is marked implemented and tested;
- matching-engine regression tests still pass unchanged;
- golden sample inputs produce equivalent rows, calculations, workbook structure, filenames and import text;
- existing MongoDB records remain readable and editable;
- refresh, sign-out/sign-in, deployment restart and concurrent sessions do not lose workspace or saved data;
- generated files can be downloaded again from archive after a fresh deployment;
- no long-running process depends on a Vercel Function staying alive;
- the old Streamlit deployment remains available for rollback until sign-off.

## Source files retained as the calculation and format references

`matching_engine.py`, `mongo_store.py`, `item_templates.py`, and `xlsx_template.py` are the calculation, persistence, and document-format references. Reimplementations must be compared against these sources rather than approximating their behaviour.
