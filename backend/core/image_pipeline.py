"""Image to Excel with local OCR and clipboard-assisted image input."""
import io
import re

import pandas as pd
from PIL import Image

try:
    import numpy as np
    from rapidocr import RapidOCR
    OCR_ERROR = None
except Exception as exc:
    np, RapidOCR = None, None
    OCR_ERROR = f"{type(exc).__name__}: {exc}"




def visual_rows(result, tolerance=14):
    boxes = getattr(result, "boxes", None)
    texts = getattr(result, "txts", None)
    if boxes is None or texts is None:
        return []
    tokens = []
    for box, text in zip(boxes, texts):
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        tokens.append((sum(ys) / len(ys), min(xs), max(xs), str(text)))
    tokens.sort(key=lambda item: (item[0], item[1]))
    grouped = []
    for token in tokens:
        row = next((r for r in reversed(grouped) if abs(r[0] - token[0]) <= tolerance), None)
        if row is None:
            grouped.append([token[0], [token]])
        else:
            row[1].append(token)
            row[0] = sum(t[0] for t in row[1]) / len(row[1])
    output = []
    for _, row in grouped:
        row.sort(key=lambda item: item[1])
        widths = [(item[2] - item[1]) / max(1, len(item[3])) for item in row]
        gap = max(18, min(70, sorted(widths)[len(widths) // 2] * 2.8))
        cells, current, right = [], [], None
        for token in row:
            if current and right is not None and token[1] - right > gap:
                cells.append(" ".join(t[3] for t in current).strip())
                current = []
            current.append(token)
            right = token[2]
        if current:
            cells.append(" ".join(t[3] for t in current).strip())
        if cells:
            output.append(cells)
    return output


def make_frame(rows, mode):
    if not rows:
        return pd.DataFrame()
    if mode == "Only Table":
        rows = [row for row in rows if len([v for v in row if str(v).strip()]) >= 2]
    if not rows:
        return pd.DataFrame()
    width = max(map(len, rows))
    rows = [row + [""] * (width - len(row)) for row in rows]
    first = rows[0]
    words = sum(bool(re.search(r"[A-Za-z]", value)) for value in first)
    if len(first) >= 2 and words >= max(2, len(first) // 2):
        headers, seen = [], {}
        for i, value in enumerate(first):
            name = re.sub(r"\s+", " ", str(value)).strip() or f"Column {i + 1}"
            seen[name] = seen.get(name, 0) + 1
            headers.append(name if seen[name] == 1 else f"{name}_{seen[name]}")
        return pd.DataFrame(rows[1:], columns=headers)
    return pd.DataFrame(rows, columns=[f"Column {i + 1}" for i in range(width)])


def xlsx_bytes(frame):
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="openpyxl") as writer:
        frame.to_excel(writer, index=False, sheet_name="Extracted Data")
        ws = writer.sheets["Extracted Data"]
        for col in ws.columns:
            letter = col[0].column_letter
            width = max((len(str(cell.value or "")) for cell in col[:100]), default=10)
            ws.column_dimensions[letter].width = min(max(width + 2, 12), 48)
    return buf.getvalue()



_ENGINE = None

def engine():
    global _ENGINE
    if RapidOCR is None:
        raise RuntimeError(OCR_ERROR or "RapidOCR is unavailable.")
    if _ENGINE is None:
        _ENGINE = RapidOCR()
    return _ENGINE

def split_text(text, mode="Only Table"):
    """Split pasted text into rows and cells.

    Tabs win, then two or more spaces, then semicolons, then commas, so
    numbers such as 1,200.00 stay in one cell when tabs are present.
    """
    rows = []
    for line in str(text).replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if not line.strip():
            continue
        if "\t" in line:
            cells = line.split("\t")
        elif re.search(r"\s{2,}", line):
            cells = re.split(r"\s{2,}", line)
        elif line.count(";") >= 2:
            cells = line.split(";")
        elif line.count(",") >= 1:
            cells = line.split(",")
        else:
            cells = [line]
        rows.append([cell.strip() for cell in cells])
    return rows


def analyze_text(text, mode: str = "Only Table"):
    rows = split_text(text, mode)
    frame = make_frame(rows, mode)
    raw_text = "\n".join("\t".join(row) for row in rows)
    return frame, raw_text


def analyze_image(raw: bytes, mode: str = "Only Table"):
    if np is None or RapidOCR is None:
        raise RuntimeError(OCR_ERROR or "RapidOCR is unavailable.")
    image = Image.open(io.BytesIO(raw)).convert("RGB")
    rows = visual_rows(engine()(np.array(image)))
    frame = make_frame(rows, mode)
    raw_text = "\n".join("\t".join(str(cell) for cell in row) for row in rows)
    return frame, raw_text, image.size
