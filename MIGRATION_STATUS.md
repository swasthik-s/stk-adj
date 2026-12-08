# STK-ADJ Web migration status

## Implemented in the current branch
- Next.js App Router shell, responsive workspace navigation and dark UI.
- FastAPI backend entrypoint at api/index.py.
- Signed-cookie authentication middleware and PIN verification/session/logout API foundations.
- Digital PDF table/text extraction to Excel.
- Image OCR to Excel using RapidOCR.
- Master CSV audit API with automatic column detection, negative stock, below-cost, missing and duplicate barcode flags.
- Original matching engine exposed through bundle-break and wrong-sale endpoints.
- Original negative-stock parser, candidate validator, verification workbook, adjustment workbook and iTrade TXT generation functions extracted from Streamlit UI and retained as Python core logic.
- Negative-stock analysis, verification export/import and adjustment ZIP endpoints.
- Original item request PDF generator and Excel template scan/fill engines exposed as API endpoints.
- MongoDB settings read/write and archive listing/download endpoints.
- Original matching, item template, Excel template and MongoDB store modules copied without changing their business logic.

## Remaining before production parity
- Complete Next.js UI for negative stock, candidate editing, verification round-trip, adjustment generation and download.
- Original PDF invoice-specific extraction, scanned-PDF OCR fallback, diagnostics and exact PDF UI options.
- Original image editor modes, paste flow, editable row grid and download parity.
- Complete master-audit UI, all tabs/filters, CSV/XLSX reports and exact classification parity.
- Item template creation/activation/description UI, persistent reference numbering and saved template editing.
- Custom Excel mapping editor, sample validation, saved layouts and LibreOffice-based PDF output in a compatible worker.
- Full archive UI including session restoration, run details, snapshot details, batch deletion and file download.
- Settings retention/pruning controls, defaults, signatories and PIN management.
- Direct-to-object-storage uploads for large files and durable queued processing for long-running jobs.
- Vercel deployment/build verification, existing MongoDB compatibility test and golden-file parity suite.

An API endpoint alone does not complete a feature. Update this register only after its frontend workflow, output parity and persistence behaviour have been tested.
