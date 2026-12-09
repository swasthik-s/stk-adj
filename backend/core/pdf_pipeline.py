"""Vercel-safe PDF processing pipeline extracted from the original PDF-to-Excel workflow."""
import io
import json
import re
import pandas as pd
import pdfplumber
try:
    import numpy as np
    import pypdfium2 as pdfium
    from rapidocr import RapidOCR
    OCR_ENGINE = "rapidocr"
    OCR_ERROR = None
except Exception as exc:
    np, pdfium, RapidOCR = None, None, None
    OCR_ENGINE = None
    OCR_ERROR = f"{type(exc).__name__}: {exc}"
_RAPID = None

def _rapid():
    global _RAPID
    if RapidOCR is None:
        raise RuntimeError(OCR_ERROR or "RapidOCR is unavailable.")
    if _RAPID is None:
        _RAPID = RapidOCR()
    return _RAPID

ALIAS = {
    "BARCODE": ["BARCODE", "ITEM CODE", "ITEMCODE", "CODE", "EAN"],
    "DESCRIPTION": ["DESCRIPTION", "ITEM NAME", "PARTICULARS", "ITEM"],
    "QTY": ["QTY", "QUANTITY", "RECD QTY", "REC QTY"],
    "PRICE": ["UNIT PRICE", "RATE", "PRICE", "COST", "UNIT COST"],
    "AMOUNT": ["AMOUNT", "VALUE", "NET AMOUNT"],
    "UNIT": ["UNIT", "UOM"],
    "SL": ["SL.NO", "SL NO", "S.NO", "SR.NO", "SR"],
    "VAT": ["VAT AMT", "VAT AMOUNT", "TAX AMT"],
    "AFTER": ["AFTER VAT AMT", "AFTER VAT", "GROSS"],
}

NUMTOK = re.compile(r"^[\d,]+(?:\.\d+)?$")

def _clean(x):
    return re.sub(r"\s+", " ", str(x or "")).strip()



def _num(x):
    try:
        return float(str(x).replace(",", "").strip())
    except (TypeError, ValueError):
        return None



def _find(hdr, keys):
    for k in keys:
        if k in hdr:
            return hdr.index(k)
    for i, h in enumerate(hdr):
        for k in keys:
            if h and k in h:
                return i
    return None



def header_score(row):
    """How much a row looks like column headings."""
    cells = [_clean(c) for c in row]
    filled = [c for c in cells if c]
    if len(filled) < 3:
        return 0
    numeric = sum(1 for c in filled if re.fullmatch(r"[\d,.\-]+", c))
    if numeric >= len(filled) / 2:
        return 0
    short = sum(1 for c in filled if len(c) <= 24)
    wordy = sum(1 for c in filled if re.search(r"[A-Za-z]", c))
    return short + wordy + len(set(filled))



def tidy_table(rows, min_rows=2):
    """Strip the preamble above the headings and return a clean frame."""
    if not rows or len(rows) < 2:
        return None, None
    best_i, best = None, 0
    for i, r in enumerate(rows[:8]):
        sc = header_score(r)
        if sc > best:
            best_i, best = i, sc
    if best_i is None:
        return None, None

    hdr = [_clean(c) for c in rows[best_i]]
    hdr = [h or f"col{k}" for k, h in enumerate(hdr, start=1)]
    body = []
    for r in rows[best_i + 1:]:
        cells = [_clean(c) for c in r]
        if not any(cells):
            continue
        if header_score(r) >= best:          # heading repeated at a page break
            continue
        body.append(cells[:len(hdr)] + [""] * max(0, len(hdr) - len(cells)))

    if len(body) < min_rows:
        return None, None
    df = pd.DataFrame(body, columns=hdr)
    df = df.loc[:, ~(df == "").all(axis=0)]
    df = df.loc[~(df == "").all(axis=1)]
    if df.shape[1] < 3 or len(df) < min_rows:
        return None, None
    return df, tuple(df.columns)



def read_pdf(raw: bytes):
    pages, tables = [], []
    with pdfplumber.open(io.BytesIO(raw)) as pdf:
        for i, page in enumerate(pdf.pages, start=1):
            text = page.extract_text() or ""
            pages.append({"n": i, "text": text})
            for j, t in enumerate(page.extract_tables() or [], start=1):
                tables.append((i, j, t))
    return pages, tables



def invoice_lines(tables):
    """Line items, if any table carries a BARCODE and a QTY column."""
    out = []
    for pno, _, tb in tables:
        hrow = hdr = None
        for i, r in enumerate(tb):
            h = [_clean(c).upper() for c in r]
            if (_find(h, ALIAS["BARCODE"]) is not None
                    and _find(h, ALIAS["QTY"]) is not None):
                hrow, hdr = i, h
                break
        if hrow is None:
            continue
        ix = {k: _find(hdr, v) for k, v in ALIAS.items()}
        for r in tb[hrow + 1:]:
            code = (_clean(r[ix["BARCODE"]]) if ix["BARCODE"] is not None
                    and ix["BARCODE"] < len(r) else "")
            if not re.fullmatch(r"\d{6,14}", code):
                continue

            def cell(key, as_num=False):
                i = ix.get(key)
                if i is None or i >= len(r):
                    return None if as_num else ""
                return _num(r[i]) if as_num else _clean(r[i])

            out.append({"SL": cell("SL", True), "Barcode": code,
                        "Description": cell("DESCRIPTION"),
                        "Unit": cell("UNIT"), "Qty": cell("QTY", True),
                        "UnitPrice": cell("PRICE", True),
                        "Amount": cell("AMOUNT", True),
                        "VatAmt": cell("VAT", True),
                        "AfterVat": cell("AFTER", True)})
    df = pd.DataFrame(out)
    if len(df):
        df = df.drop_duplicates(subset=["SL", "Barcode"]).reset_index(drop=True)
    return df




def lines_from_text(text, trailing=6):
    """Rebuild invoice rows from plain text, for pages that were OCR'd or
    have no ruled table.

    Read from the RIGHT: the money columns are always the last few numeric
    tokens (qty, price, amount, vat %, vat amount, after vat). Anchoring on
    the left breaks whenever OCR fumbles a narrow column — the CF column's
    "1" came back as "L" and ">" on two rows of the test invoice."""
    out = []
    for ln in text.splitlines():
        toks = ln.split()
        i = next((k for k, t in enumerate(toks)
                  if re.fullmatch(r"\d{6,14}", t)), None)
        if i is None:
            continue
        tail = []
        for t in reversed(toks):
            if NUMTOK.match(t):
                tail.append(t)
            else:
                break
        if len(tail) < trailing:
            continue
        tail = list(reversed(tail))[-trailing:]
        qty, price, amount, _vatpct, vatamt, after = [_num(x) for x in tail]
        sl = _num(toks[0]) if i > 0 and toks[0].isdigit() else None
        desc = " ".join(toks[i + 1:len(toks) - len(tail)])
        out.append({"SL": sl, "Barcode": toks[i], "Description": desc,
                    "Unit": "", "Qty": qty, "UnitPrice": price,
                    "Amount": amount, "VatAmt": vatamt, "AfterVat": after})
    df = pd.DataFrame(out)
    return (df.drop_duplicates("Barcode").reset_index(drop=True)
            if len(df) else df)



def invoice_head(full):
    def grab(pat):
        m = re.search(pat, full, re.I)
        return m.group(1).strip() if m else None
    return {"Invoice no": grab(r"INV NO\s*:?\s*([A-Z0-9\-/]+)"),
            "Date": grab(r"Date\s*:?\s*(\d{1,2}-[A-Za-z]{3}-\d{4})"),
            "Supplier TRN": grab(r"TRN\s*:?\s*(\d{10,20})"),
            "Total": _num(grab(r"\bTotal\s+([\d,]+\.\d\d)")),
            "VAT": _num(grab(r"\bVAT\s+([\d,]+\.\d\d)")),
            "Net Total": _num(grab(r"Net Total\s+([\d,]+\.\d\d)"))}



def fmt(x, dp=7):
    if x is None:
        return "0"
    return f"{float(x):.{dp}f}".rstrip("0").rstrip(".") or "0"



def to_excel(frames: dict) -> bytes:
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as xw:
        for name, df in frames.items():
            sheet = re.sub(r"[^A-Za-z0-9_ ]", "", str(name))[:31] or "SHEET"
            df.to_excel(xw, sheet_name=sheet, index=False)
            ws = xw.sheets[sheet]
            for col in ws.iter_cols(min_row=1, max_row=1):
                letter = col[0].column_letter
                width = max(len(str(col[0].value or "")) + 2, 12)
                body = [len(str(ws.cell(row=r, column=col[0].column).value or ""))
                        for r in range(2, min(ws.max_row, 60) + 1)]
                ws.column_dimensions[letter].width = min(
                    max([width] + body) + 2, 48)
    return buf.getvalue()



def _ocr_boxes(img):
    """(box, text) pairs from whichever RapidOCR is installed. The new
    package returns an object with .boxes/.txts; the old one a list."""
    out = _rapid()(np.array(img))
    if OCR_ENGINE == "rapidocr":
        if out is None or getattr(out, "boxes", None) is None:
            return []
        return list(zip(out.boxes, out.txts))
    res = out[0] if isinstance(out, tuple) else out
    return [(r[0], r[1]) for r in (res or [])]



def _rows_from_boxes(res, tol=14):
    """Rebuild visual rows from OCR boxes using their y positions, then order
    each row left to right. Without this the columns interleave."""
    items = sorted((float(sum(p[1] for p in box)) / 4,
                    float(sum(p[0] for p in box)) / 4, txt)
                   for box, txt in (res or []))
    rows, cur, last = [], [], None
    for y, x, txt in items:
        if last is None or abs(y - last) <= tol:
            cur.append((x, txt))
        else:
            rows.append(cur)
            cur = [(x, txt)]
        last = y
    rows.append(cur)
    return [" ".join(t for _, t in sorted(r)) for r in rows if r]



def ocr_page(raw: bytes, index: int, dpi: int):
    if pdfium is None or OCR_ENGINE is None:
        raise RuntimeError(OCR_ERROR or "PDF OCR dependencies are unavailable.")
    doc = pdfium.PdfDocument(io.BytesIO(raw))
    img = doc[index].render(scale=dpi / 72).to_pil().convert("RGB")
    if OCR_ENGINE in ("rapidocr", "rapidocr_legacy"):
        res = _ocr_boxes(img)
        return "\n".join(_rows_from_boxes(res))
    return pytesseract.image_to_string(img, config="--psm 6")



def ocr_pages(raw: bytes, which: tuple, dpi: int = 300):
    return {i: ocr_page(raw, i, dpi) for i in which}



def process_pdf(raw: bytes, source_name: str = "document", only_data: bool = True,
                merge_same: bool = True, prefix: str = "SML", dpi: int = 300):
    pages, raw_tables = read_pdf(raw)
    need = [page["n"] for page in pages if len(page["text"].strip()) < 40]
    ocr_used = []
    if need:
        try:
            got = ocr_pages(raw, tuple(number - 1 for number in need), dpi)
            for page in pages:
                if page["n"] in need and got.get(page["n"] - 1, "").strip():
                    page["text"] = got[page["n"] - 1]
                    ocr_used.append(page["n"])
        except Exception as exc:
            raise RuntimeError(f"OCR failed: {type(exc).__name__}: {exc}") from exc
    full = "\n".join(page["text"] for page in pages)
    if not full.strip():
        raise ValueError("Nothing could be read from this PDF.")
    invoice = invoice_lines(raw_tables)
    from_text = lines_from_text(full)
    if len(from_text):
        if len(invoice):
            have = set(invoice["Barcode"].astype(str))
            extra = from_text[~from_text["Barcode"].astype(str).isin(have)]
            if len(extra):
                invoice = pd.concat([invoice, extra], ignore_index=True)
                if invoice["SL"].notna().all():
                    invoice = invoice.sort_values("SL").reset_index(drop=True)
        else:
            invoice = from_text
    head = invoice_head(full)
    stem = re.sub(r"[^A-Za-z0-9]+", "_", (head.get("Invoice no") or source_name.rsplit(".", 1)[0]))[:40] or "document"
    files = {}
    summary = {"pages": len(pages), "table_blocks": len(raw_tables), "ocr_pages": ocr_used,
               "invoice_lines": int(len(invoice)), "invoice": head, "tables_kept": 0,
               "blocks_skipped": 0, "ocr_import_withheld": False}
    if len(invoice):
        amount = float(invoice["Amount"].sum()) if invoice["Amount"].notna().any() else None
        gross = float(invoice["AfterVat"].sum()) if invoice["AfterVat"].notna().any() else None
        calc = (invoice["Qty"] * invoice["UnitPrice"]).round(2)
        off = invoice[(calc - invoice["Amount"].round(2)).abs() > 0.02]
        reconciled = amount is not None and head.get("Total") is not None and abs(round(amount - head["Total"], 2)) <= 0.05
        txt = ("\n".join(f"{prefix},{row.Barcode},{fmt(row.UnitPrice)},{fmt(row.Qty, 3)}"
                          for row in invoice.itertuples() if row.UnitPrice is not None) + "\n").encode("ascii", "ignore")
        xlsx = to_excel({"LINES": invoice.drop(columns=["SL"]),
                         "INVOICE": pd.DataFrame([(key, value) for key, value in head.items()], columns=["Field", "Value"])})
        if ocr_used and not reconciled:
            summary["ocr_import_withheld"] = True
            files[f"{stem}_OCR_UNVERIFIED.xlsx"] = xlsx
            files[f"{stem}_OCR_UNVERIFIED.csv"] = invoice.to_csv(index=False).encode("utf-8-sig")
        else:
            files[f"{stem}.xlsx"] = xlsx
            files[f"{stem}.txt"] = txt
            files[f"{stem}.csv"] = invoice.to_csv(index=False).encode("utf-8-sig")
        summary["invoice_amount"] = amount
        summary["invoice_after_vat"] = gross
        summary["invoice_total_difference"] = None if amount is None or head.get("Total") is None else round(amount-head["Total"],2)
        summary["qty_price_mismatch_rows"] = int(len(off))
    kept, skipped = [], []
    for page_number, block_number, table in raw_tables:
        frame, signature = tidy_table(table, 2 if only_data else 1)
        if frame is None:
            skipped.append({"Block": f"page {page_number}, block {block_number}", "Raw rows": len(table)})
            if only_data:
                continue
            frame, signature = pd.DataFrame(table).fillna("").astype(str), None
        kept.append([f"page {page_number}", frame, signature])
    if merge_same and kept:
        groups, order = {}, []
        for name, frame, signature in kept:
            key = signature or name
            if key in groups:
                groups[key][1] = pd.concat([groups[key][1], frame], ignore_index=True)
                groups[key][0] += f", {name.split()[-1]}"
            else:
                groups[key] = [name, frame]
                order.append(key)
        kept = [[groups[key][0], groups[key][1], key] for key in order]
    summary["tables_kept"] = len(kept)
    summary["blocks_skipped"] = len(skipped)
    for index, (name, frame, _signature) in enumerate(kept, 1):
        safe = re.sub(r"[^A-Za-z0-9_-]+", "_", name)[:28] or f"table_{index}"
        files[f"{stem}_{safe}.xlsx"] = to_excel({"TABLE": frame})
        files[f"{stem}_{safe}.csv"] = frame.to_csv(index=False).encode("utf-8-sig")
        files[f"{stem}_{safe}.txt"] = frame.to_csv(index=False, sep="\t").encode("utf-8")
    if kept:
        files[f"{stem}_all_tables.xlsx"] = to_excel({f"T{index}_{name}": frame for index,(name,frame,_sig) in enumerate(kept,1)})
    if skipped:
        files[f"{stem}_skipped_blocks.csv"] = pd.DataFrame(skipped).to_csv(index=False).encode("utf-8-sig")
    text = re.sub(r"\n{3,}", "\n\n", "\n\n".join(page["text"] for page in pages))
    files[f"{stem}_extracted_text.txt"] = text.encode("utf-8")
    text_rows = [{"page": page["n"], "line": index+1, "text": line}
                 for page in pages for index,line in enumerate(page["text"].splitlines()) if line.strip()]
    files[f"{stem}_text_lines.xlsx"] = to_excel({"LINES": pd.DataFrame(text_rows)})
    preview = {"columns": [], "rows": []}
    sample = None
    if len(invoice):
        sample = invoice.drop(columns=["SL"])
    elif kept:
        sample = kept[0][1]
    if sample is not None:
        sample = sample.head(500).fillna("")
        preview = {"columns": [str(column) for column in sample.columns],
                   "rows": json.loads(sample.to_json(orient="records"))}
    summary["preview"] = preview
    return files, summary
