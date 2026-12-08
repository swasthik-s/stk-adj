# STK-ADJ Web migration status

## Implemented in the current branch

### Deployment foundation
- Next.js 16 App Router frontend with TypeScript, Tailwind CSS and responsive dark workspace.
- One Vercel Services project with Next.js frontend and FastAPI Python 3.12 backend services.
- Vercel Services routing: /api/* to FastAPI and /blob/* to the Next.js upload-grant route.
- Public upload-grant endpoint issues short-lived signed URLs for private Vercel Blob uploads; file bytes bypass the function request body.
- Authentication was intentionally removed; API and application are public.
- MongoDB Atlas adapter preserving the existing stockadj collections and document schema.

### Processing engines and APIs
- Original bundle-break and wrong-sale matching engine copied unchanged and exposed through API endpoints.
- Original negative-stock parsing, candidate validation, verification workbook, adjustment workbook and iTrade TXT generation functions extracted from the Streamlit UI into a UI-independent Python module.
- Negative-stock analysis, candidate filtering/selection, manual barcode pairs, verification workbook export/re-import, adjustment ZIP generation and batch persistence APIs.
- Original PDF invoice, table and text extraction helpers extracted into a Python pipeline, including scanned-page OCR fallback, invoice total reconciliation, withheld OCR import TXT, table cleanup, repeated-header handling and diagnostics.
- Original image OCR visual-row grouping and frame/XLSX generation functions extracted into a Python pipeline.
- Editable image extraction API and Excel/CSV/TXT/raw OCR export API.
- Full master-audit analysis engine with editable source-column mapping, negative stock, below-cost, missing/zero cost, missing/zero selling price, duplicate barcode, healthy/critical/investigate classification, suggested action and Excel report API.
- Original item request PDF generator exposed through an API endpoint.
- Original custom Excel layout scan/fill engines exposed through API endpoints.
- MongoDB settings read/write, storage diagnostics/pruning, archive listing/detail, session and matching-run restoration, session/batch deletion and batch file download endpoints.
- Persistent item template save/list/load/delete and PDF download APIs.
- Persistent custom Excel layout save/list/load/fill/delete APIs.

### Frontend workspaces
- Overview and responsive navigation for all source modules.
- Direct public workspace entry; no PIN login or session.
- PDF extraction workspace with processing options and ZIP export.
- Image OCR workspace with clipboard paste, editable grid and multi-format export.
- Negative-stock source upload, analysis, candidate filtering/selection, manual pair creation, verification export/import, saved-session restoration and adjustment ZIP workflow.
- Master audit upload, column remapping, overview, issue tabs, filters and Excel export.
- Item request PDF form with saved-template CRUD, custom Excel layout scan/fill with saved-layout reuse, archive viewer/restore/download/delete and settings/PIN/storage-retention UI.

## Remaining before production parity
- Validate PDF pipeline output against all original sample invoices, including exact columns, rounding, filenames, OCR engine behaviour and multi-file handling.
- Finish remaining negative-stock presentation details: original linked chart modes (Bars, Line, Area, Pareto, Donut), candidate notes, and exact parity of all workbook labels/units and reconciliation outputs.
- Verify item template creation/activation/description field mapping, reference numbering and saved template edit/reissue behaviour against original sample PDFs.
- Complete custom layout visual field-mapping editor, sample validation, all workbook edge cases and LibreOffice PDF conversion in a compatible worker.
- Complete snapshot restoration, matching-run detail parity, archive search/filtering and retention policy edge cases.
- Verify settings autosave controls, signatories, all retention defaults and pruning results against original Streamlit behaviour.
- Add robust session CSRF/origin checks, secure per-user authorization if multi-user access is introduced, upload expiry/cleanup and production security review.
- Validate private Vercel Blob credentials for both the Next.js upload-grant route and Python backend reader, plus large-file processing under the actual Vercel plan.
- Verify backend Python bundle remains below 500 MB and OCR dependencies build successfully.
- Run frontend production build and Python regression suite; resolve CI and deployment errors.
- Compare every workflow against golden source files and test existing MongoDB records in a staging database.
- Deploy both Vercel projects and complete end-to-end testing before changing the primary URL.

An API endpoint alone does not complete a feature. Update this register only after the frontend workflow, business-rule parity, output parity and persistence behaviour have been tested.

## Validation status

- A GitHub Actions workflow has been added for the Next.js production build and Python regression tests.
- No successful CI run is recorded yet; the latest run did not execute job steps, so build and test results remain unverified.
- No Vercel deployment has been created from this branch. Both Vercel projects still require environment configuration and deployment.
- The Streamlit `main` branch remains the production fallback.
