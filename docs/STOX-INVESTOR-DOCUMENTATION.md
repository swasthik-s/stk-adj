# STOX — Product & Technology Documentation

*As of 2026-12-10 · STOX product team*

## Contents

1. Executive summary
2. The problem
3. The product
4. The stock intelligence engine
5. Architecture and technology
6. Data model
7. Scale and performance
8. Quality and verification
9. Current status
10. Roadmap, A to Z
11. Risks and how they are handled
12. Operating requirements
13. What we need next
14. Appendix

---

## 1. Executive summary

STOX is a desktop and web workspace for retail and distribution inventory operations. It reads the iTrade stock system, keeps the item master clean, and checks daily stock movement against physical stock.

Most stock systems record what happened. They do not tell you if the record is correct, complete or consistent. STOX adds that check. It reconciles every item, every branch, every day, and names the reason when the numbers do not match.

Three product ideas drive the design:

1. **One clean item master.** Every barcode, unit, conversion factor, branch price and branch cost in one place.
2. **Evidence, not guesses.** Every finding links back to the table it came from. If data is missing, the product says so in red and never shows a made-up number.
3. **Review-only by design.** STOX prepares workbooks and files. It never posts stock or price changes into iTrade. A person always approves the change.

The product is built and running. The item master, document conversion, negative-stock workflow, reporting and the full stock reconciliation engine are complete. One part is not built yet: the nightly agent that copies iTrade data into the STOX database. Until that agent runs, the stock screens show an empty state with a clear warning. Section 9 states this plainly.

> **Important.** This document describes what exists today. It does not forecast revenue, customers or market size. Every capability listed here can be opened in the running application.

## 2. The problem

A distributor with 300,000+ items and several branches faces five daily problems.

| Problem | What it costs |
| --- | --- |
| Stock does not match the shelf | Shrinkage hides inside the noise. Nobody can tell a real loss from a booking error. |
| Negative stock | Items show stock below zero. Staff break outers by hand to fix it. |
| Weak item data | Missing barcodes, wrong pack sizes and missing costs break ordering, pricing and labels. |
| Manual reconciliation | A person compares two spreadsheets. It takes hours, it is not repeatable, and no one can audit it. |
| Supplier documents arrive as PDFs | Item and invoice data is re-typed by hand, with errors. |

Root cause: the stock system is a recording system, not a checking system. Nobody owns the difference between expected stock and actual stock, because nobody can calculate it fast enough.

## 3. The product

STOX is one application with 31 modules in six groups. All modules share one item master and one storage layer.

| Group | Modules | Purpose |
| --- | --- | --- |
| **Workspace** | Overview, Item master, PDF to Excel, Image to Excel | Bring documents in and keep one live catalogue |
| **Inventory** | Negative stock, Master audit, Item fixer, Image fixer, Item templates, Custom layouts | Check and repair item and stock data |
| **Intelligence** | AI workspace, Repricer, Risk analyser, Order creator, Promotion hub, Reports | Prices, orders, promotions and management reports |
| **Stock** | Item intelligence, Stock movements, Reconciliation, Exceptions, Data quality, Stock reports, System health | The reconciliation engine and its findings |
| **Printing** | Label designer, Labels, Batch print | ZPL and A4 label production for Zebra printers |
| **System** | Approvals, Administration, Archive & history, Database, Settings | Control, audit trail and storage |

### 3.1 What each module does

| Module | Function |
| --- | --- |
| Item master | Imports the iTrade masterlist (CSV, TSV, XLSX, XLS), maps columns, keeps one catalogue, edits items inline or in bulk, values stock and exports. |
| PDF to Excel | Reads supplier invoice PDFs, extracts tables and barcodes, checks invoice totals, uses local OCR for scans, and returns a workbook plus an iTrade import file. |
| Image to Excel | Local OCR on photos and screenshots, editable grid, export to Excel, CSV and text. |
| Negative stock | Matches negative lines to the master, proposes safe outer-to-single breaks, prints a staff check sheet, then builds adjustment workbooks and iTrade files. |
| Master audit | Finds negative stock, below-cost pricing, missing data and duplicate barcodes in the masterlist. |
| Repricer | Sets a gross-profit target and a price floor and ceiling per category, simulates price points and sends changes to approval. |
| Risk analyser | Scores pricing, stock, expiry, buying and sales risk, with money at stake and a corrective action. |
| Order creator | Builds replenishment from daily sales, lead time, safety days, open orders, minimum order quantity and pack size. |
| Promotion hub | Simulates percentage, fixed, bundle and buy-X-get-Y promotions, with below-cost and stock checks. |
| Labels and printing | Designs ZPL label formats with barcodes, batches CSV rows into labels, prints A4 sheets or raw ZPL. |
| Approvals | Holds every price change, merge, stock correction and purchase order until a person approves it. Keeps the audit trail. |
| Administration | Roles, approval rights, thresholds, backup, restore and workspace reset. |
| Database | Connects the shared cloud database. Every PC then sees the same items. |
| Item intelligence | Full profile per item from Supabase: all barcodes, unit, conversion, branch price, branch cost, stock per branch, data gaps. |
| Stock movements | Source movement history in base units, with totals by type and branch. |
| Reconciliation | Opening + stock in − stock out against the actual closing count, with variance and a reason per line. |
| Exceptions | 7 exception checks with severity, money at stake and source reference. |
| Data quality | 7 data-quality checks across the master and the movement feed. |
| Stock reports | 7 reports, exportable, all built from saved rows only. |
| System health | Schema state, last ingest run, data completeness, open findings, migration control. |

## 4. The stock intelligence engine

This is the core of the product and the newest part of the build. It answers one question: does the recorded stock movement explain the counted stock?

### 4.1 The reconciliation formula

```text
expected closing = opening
                 + goods received (GRN)
                 + sales returns
                 + transfer receipts
                 + positive adjustments
                 - sales
                 - purchase returns
                 - transfer issues
                 - damages
                 - negative adjustments

variance = actual closing count - expected closing
```

Two rules protect the result:

1. **Only verified movement types count.** The engine accepts nine types: GRN, SALES, SALES_RETURN, PURCHASE_RETURN, TRANSFER_IN, TRANSFER_OUT, ADJUSTMENT_POS, ADJUSTMENT_NEG and DAMAGE. Any other type goes to Data quality and is left out of expected stock.
2. **Missing data is not a discrepancy.** If the opening count, the closing count or the day's movements are missing, the line is marked `incomplete`. It never becomes a confirmed variance.

Every line ends in one of three states: `matched` (expected equals actual), `variance` (a real gap with a money value) or `incomplete` (data is missing, so no claim is made).

### 4.2 Fourteen automated checks

The engine writes each finding to one table, `stox_issues`, with severity, branch, item, barcode, money value and the source table. That makes every finding traceable.

| Exception checks (7) | Data-quality checks (7) |
| --- | --- |
| Negative stock | Missing master data |
| Sales below cost | Invalid barcode |
| Missing item mapping | Invalid price |
| Duplicate transaction | Missing unit |
| Wrong unit conversion | Missing transaction reference |
| Unexplained variance | Incomplete snapshot |
| Branch inconsistency | Unrecognized transaction type |

### 4.3 Seven reports

Daily reconciliation, historical reconciliation, item discrepancy, branch comparison, negative stock, cost anomaly and data quality. Every report reads saved rows only. Nothing is estimated. Each one exports to CSV.

### 4.4 Seven screens

| Screen | What the user sees |
| --- | --- |
| Item intelligence | One profile per item: every barcode, unit, conversion, branch price, branch cost, stock per branch, and the gaps. |
| Stock movements | Filter by type, branch, date and search. Totals by type and branch. All quantities in base units. |
| Reconciliation | Choose branch and day, preview, save the run, read every line with its status and reason, review past runs. |
| Exceptions | The seven exception checks, with severity and money at stake. |
| Data quality | The seven quality checks, with the source reference for each. |
| Stock reports | The seven reports with CSV export. |
| System health | Schema state, last ingest run, completeness, open findings, and the migration button. |

> **Note.** When a source table has no rows, every screen shows a red warning and names the missing table. It does not show sample numbers. This is a deliberate product rule: a wrong number is worse than an empty screen.

## 5. Architecture and technology

| Layer | Technology | Role |
| --- | --- | --- |
| Interface | Next.js 16, React 19, TypeScript, Tailwind CSS v4 | 31 modules, one workspace shell, server-side data fetching |
| Analysis services | FastAPI, Python 3.12 | Document conversion, OCR, matching, file building, reconciliation, reports |
| Database | Supabase (PostgreSQL) | Item master, stock facts, reconciliation results, findings |
| Desktop | Electron 45, electron-builder | Windows installer, local printer access, offline use |
| Archive (optional) | MongoDB | Long-term archive of generated batches and files |

### 5.1 Data flow

```text
 iTrade stock system                STOX
 ───────────────────                ────
 transactions, counts  ──read-only──▶  nightly ingestion agent
 prices, branches                     │  (separate process, SELECT only)
                                      ▼
                              Supabase PostgreSQL
                              ├─ source tables (agent writes)
                              └─ result tables (STOX writes)
                                      │
                                      ▼
                              FastAPI analysis service
                                      │
                                      ▼
                              Next.js screens and reports
```

### 5.2 What the separation buys

- **No write path to iTrade.** STOX cannot change stock or price data. The agent has read-only rights.
- **Traceability.** A finding names the table it came from. An auditor can follow any number back to its source.
- **Safe re-runs.** A unique key on the source document stops double counting when a job runs twice.
- **Separation of facts and opinions.** Source facts and STOX findings live in different tables, so a finding can always be recomputed.

## 6. Data model

### 6.1 Tables and owners

| Table | Owner | Contents |
| --- | --- | --- |
| `products` | Existing master | Item number, title, category, unit, conversion factor, price, barcode |
| `product_identifiers` | Existing master | Every extra barcode with its unit and conversion factor |
| `outlets` | Existing master | Branch code and name |
| `items` | STOX | The working item master saved by the app, one row per item |
| `stox_movements` | Ingestion agent | One row per transaction line, already in base units |
| `stox_stock_snapshots` | Ingestion agent | Closing stock per item, branch and day |
| `stox_branch_prices` | Ingestion agent | Selling price and cost per branch |
| `stox_ingest_runs` | Ingestion agent | One row per nightly run: status, rows read, rows written, message |
| `stox_reconciliation_runs` | STOX | One saved reconciliation per day and branch, with totals |
| `stox_reconciliation_lines` | STOX | One line per item: all nine quantities, expected, actual, variance, status |
| `stox_issues` | STOX | Exceptions and data-quality findings |
| `stox_migrations` | STOX | Applied migration and checksum |

### 6.2 Design rules

1. **Additive migrations only.** Every statement is `create table if not exists` or `add column if not exists`. No existing table, column or row is dropped or rewritten.
2. **Version control for the schema.** Each migration file is applied once and its checksum is stored. A second run changes nothing, and an edited file is detected.
3. **Two owners, no overlap.** The agent writes source tables. STOX writes result tables. STOX never writes to a source table.
4. **No chain of inference.** STOX does not invent a link between two transactions. If a relationship is not in the source data, it is reported as missing data.
5. **Audit by reference.** Every finding carries `source_ref`, the table it came from.

## 7. Scale and performance

| Requirement | How it is met |
| --- | --- |
| 300,000+ items | Search, filter and paging happen in SQL, not in the browser. The browser receives 50 rows per page by default. |
| Fast screen load | Branches, item counts and health data come from one SQL statement on one connection, not seven round trips. |
| Fast joins at 300k items | Indexes on item number, barcode, identifier value, branch, date and transaction type. |
| Repeat-safe loads | Unique key on source system, table, document and line. A re-run updates instead of duplicating. |
| Long reports | Every report has a row limit and reads only saved rows. |
| Desktop use | Electron build runs the same interface with a local Python service, so it works without a browser. |

Measured on the live Supabase project: the health and status call takes about 1.7 seconds. Most of that is the network connection to the hosted database, not the query. The query itself is a single statement.

## 8. Quality and verification

### 8.1 Automated checks

| Check | Result |
| --- | --- |
| Backend test suite | 33 tests pass, including 4 new contract tests for the stock API |
| TypeScript typecheck | Passes with no errors |
| Production build | Next.js production build succeeds |
| Lint | No errors in the new stock files |

### 8.2 Manual verification done

- All seven stock screens were opened and read in a real browser against the live database.
- The reconciliation formula was proven with trial rows: opening 100, received 50, sold 30, damaged 12 gave expected 108. The actual count was 108, so the line was marked `matched`. The run, its lines and the reports all read back correctly. Every trial row was then deleted, and all tables returned to zero rows.
- The migration was applied twice. The second run reported that the database was already up to date.
- The empty state was checked: with no source rows, each screen shows a red warning and names the missing table, and no value is invented.

### 8.3 Limits stated openly

- The nightly ingestion agent is not built yet, so the source tables are empty.
- The packaged Windows installer was not rebuilt after the stock module was added.
- MongoDB is not configured, so the archive, saved settings and saved templates return a clear 503 message until it is.
- A second-PC read of the same rows was not yet tested.

## 9. Current status

| Area | State | Note |
| --- | --- | --- |
| Item master | Complete | Import, edit, value, export, images, bulk tools |
| Document conversion | Complete | PDF and image to Excel, with invoice total checks |
| Negative stock workflow | Complete | Match, check sheet, adjustment workbook, iTrade file |
| Pricing, risk, orders, promotions | Complete | Rules, simulation, approval hand-off |
| Labels and printing | Complete | ZPL design, A4 sheet, batch print |
| Stock schema | Complete and applied | 7 tables, indexed, migration controlled |
| Stock engine | Complete | Reconciliation, 14 checks, 7 reports |
| Stock screens | Complete | 7 screens, checked in a browser |
| Ingestion agent | **Not built** | Needs iTrade read-only access and table names |
| Live stock data | **None yet** | Source tables hold zero rows |
| Packaged installer | Needs rebuild | Does not yet contain the stock screens |
| Cloud archive (MongoDB) | Not configured | Returns a clear message, no silent failure |

**In one sentence:** the checking system is finished and proven. It needs its data feed to become a live product.

## 10. Roadmap, A to Z

| Phase | Work | Depends on | Proof of done |
| --- | --- | --- | --- |
| A | Base application | — | Done |
| B | Stock schema and migration control | A | Done, applied twice with no change |
| C | Reconciliation engine, checks, reports, API | B | Done, 33 tests pass |
| D | Seven stock screens | C | Done, all screens read in a browser |
| E | Nightly ingestion agent | iTrade access | Agent run log shows the same row counts as iTrade for the same day |
| F | First real reconciliation | E | One branch, one day, signed off against a physical count |
| G | Daily operation with staff | F | Two weeks of daily runs with no manual spreadsheet |
| H | Hardening | F | Rebuilt installer, second-PC check, failure alert, backup |
| Z | Optional expansion | G | Archive, forecasting, supplier scorecards, branch price intelligence |

### 10.1 Phase E in detail

1. Obtain a read-only iTrade login and the table and column names for transactions, stock, prices and branches.
2. Write the extract with SELECT only. The agent runs on its own machine, not inside STOX.
3. Convert every quantity to base units using the conversion factor.
4. Load with a repeat-safe key, so a retried job cannot double count.
5. Write one log row per run to `stox_ingest_runs`.
6. Backfill 90 days for one branch, check it, then load all branches.
7. Schedule the run at 02:00 and add a failure alert.
8. Prove the load: source counts must equal loaded counts.

### 10.2 Phase F in detail

1. Check that every iTrade item finds a row in the product master.
2. Reconcile one branch for one day.
3. Compare the variance with the physical count. If the numbers disagree, the fault is in the mapping or the units, not the formula.
4. Agree the thresholds for each finding with the stock team.
5. Save the run. Keep the signed-off day as the reference case.

## 11. Risks and how they are handled

| Risk | Effect | Control |
| --- | --- | --- |
| iTrade access is delayed | No live stock data | The rest of the product works today. The engine is proven on trial rows. |
| Item mapping is incomplete | Findings look noisy | Missing mapping is its own finding, and affected lines are `incomplete`, not `variance`. |
| Unit conversion is wrong in the source | Wrong quantities | A dedicated check compares quantity x conversion with base quantity. |
| Duplicate load | Overstated stock | Unique source key on system, table, document and line. |
| A job fails silently | Stale data looks current | Every run writes a log row. System health shows the last run and its age. |
| Someone expects STOX to fix iTrade | Wrong expectation | The product is review-only by design. It writes nothing back. |
| Database cost grows with history | Rising bill | Reports read saved rows with limits. Retention is a setting. |

## 12. Operating requirements

| Item | Requirement |
| --- | --- |
| Database | One Supabase (PostgreSQL) project, shared by every PC |
| Server | One small service for the Python analysis API |
| Desktop | Windows PC with the STOX installer, or any browser |
| Agent host | A machine that can reach iTrade on the local network |
| Printers | Zebra label printer for ZPL jobs; any printer for A4 labels |
| Network | Outbound HTTPS to the database. No inbound port needed for the desktop app. |
| Access | One read-only iTrade account for the agent. No write rights. |

## 13. What we need next

1. iTrade database type, host and a read-only login.
2. Table and column names for transaction lines, stock on hand, branch prices and branches.
3. The mapping between iTrade branch codes and the two outlets in the master.
4. A decision on where the nightly agent will run.
5. One branch and one day for the first real reconciliation, with a physical count.

## 14. Appendix

### 14.1 Stock API routes

```text
GET  /api/intel/status                    schema state, counts, last run
POST /api/intel/migrate                   apply pending migrations
GET  /api/intel/branches                  branch list
GET  /api/intel/verified-types            the nine accepted movement types
GET  /api/intel/items                     paged item search
GET  /api/intel/barcodes                  paged barcode search
GET  /api/intel/items/{item_key}          full item profile
GET  /api/intel/movements                 filtered movement history
GET  /api/intel/reconciliation            preview one branch for one day
POST /api/intel/reconciliation/run        save a reconciliation run
GET  /api/intel/reconciliation/runs       saved runs
GET  /api/intel/reconciliation/runs/{id}  lines of one run
POST /api/intel/detect                    run the 14 checks
GET  /api/intel/issues                    paged findings
GET  /api/intel/report                    one of the seven reports
```

### 14.2 Glossary

| Term | Meaning |
| --- | --- |
| GRN | Goods received note. Stock coming in from a supplier. |
| Base unit | The smallest sellable unit. An outer of 12 becomes 12 base units. |
| Snapshot | A closing stock count for one item, one branch, one day. |
| Variance | Actual closing stock minus expected closing stock. |
| Incomplete | Data is missing, so no variance is claimed. |
| Agent | The separate nightly job that copies iTrade data. It has read-only rights. |
| Review-only | STOX prepares the change. A person applies it in iTrade. |

---

*Prepared from the running application and the live database on 2026-12-10. The figures in section 8 were observed, not estimated.*
