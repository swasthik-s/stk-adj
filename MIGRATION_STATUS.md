# STK-ADJ Web migration status

## Implemented in the current branch

### Deployment foundation
- Next.js 16 App Router frontend with TypeScript, Tailwind CSS and responsive dark workspace.
- Separate FastAPI Python 3.12 backend project under backend/, intended as a second Vercel project from the same repository.
- Next.js rewrite proxy under /api/backend/* to the backend /api/* routes.
- Authenticated private Vercel Blob uploads; files are sent directly to storage rather than through a function request body.
- Signed-cookie PIN authentication, session status, sign-out, attempt throttling and PIN update API.
- MongoDB Atlas adapter preserving the existing stockadj collections and document schema.

### Processing engines and APIs
- Original bundle-break and wrong-sale matching engine copied unchanged and exposed through API endpoints.
- Original negative-stock parsing, candidate validation, verification workbook, adjustment workbook and iTrade TXT generation functions extracted from the Streamlit UI into a UI-independent Python module.
- Negative-stock analysis, verification export/import, adjustment ZIP generation and batch persistence APIs.
- Original PDF invoice, table and text extraction helpers extracted into a Python pipeline, including scanned-page OCR fallback, invoice total reconciliation, withheld OCR import TXT, table cleanup, repeated-header handling and diagnostics.
- Original image OCR visual-row grouping and frame/XLSX generation functions extracted into a Python pipeline.
- Editable image extraction API and Excel/CSV/TXT/raw OCR export API.
- Full master-audit analysis engine with editable source-column mapping, negative stock, below-cost, missing/zero cost, missing/zero selling price, duplicate barcode, healthy/critical/investigate classification, suggested action and Excel report API.
- Original item request PDF generator exposed through an API endpoint.
- Original custom Excel layout scan/fill engines exposed through API endpoints.
- MongoDB settings read/write, archive listing, session delete and batch file download endpoints.

### Frontend workspaces
- Overview and responsive navigation for all source modules.
- PIN login screen and sign-out.
- PDF extraction workspace with processing options and ZIP export.
- Image OCR workspace with clipboard paste, editable grid and multi-format export.
- Negative-stock source upload, analysis, candidate selection, verification export and adjustment ZIP workflow.
- Master audit upload, column remapping, overview, issue tabs, filters and Excel export.
- Item request PDF form, custom Excel layout scan/fill, archive viewer/download and settings/PIN UI.

## Remaining before production parity
- Validate PDF pipeline output against all original sample invoices, including exact columns, rounding, filenames, OCR engine behaviour and multi-file handling.
- Add the full negative-stock workflow details still missing from the original UI: candidate filtering/notes, manual pair creation, verified workbook re-import state updates, exact unit handling and session restoration.
- Complete item template create/activation/description workflows, reference numbering, save/reopen/edit/delete and template history.
- Complete custom layout field-mapping editor, saved layout CRUD, sample validation, all workbook edge cases and LibreOffice PDF conversion in a compatible worker.
- Complete archive session restore, snapshot detail/restore, matching run detail, batch deletion and retention pruning.
- Complete settings retention controls, autosave controls, signatories and exact defaults.
- Add robust session CSRF/origin checks, secure per-user authorization if multi-user access is introduced, upload expiry/cleanup and production security review.
- Validate Vercel Blob private read/write configuration and large-file processing under the actual Vercel plan.
- Verify backend Python bundle remains below 500 MB and OCR dependencies build successfully.
- Run frontend production build and Python regression suite; resolve CI and deployment errors.
- Compare every workflow against golden source files and test existing MongoDB records in a staging database.
- Deploy both Vercel projects and complete end-to-end testing before changing the primary URL.

An API endpoint alone does not complete a feature. Update this register only after the frontend workflow, business-rule parity, output parity and persistence behaviour have been tested.
