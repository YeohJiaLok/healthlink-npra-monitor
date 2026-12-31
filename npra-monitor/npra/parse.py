"""PDF table -> validated records.

Strict on purpose: a document either parses completely or raises ParseError.
A half-parsed regulator document is worse than a loud failure.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import pdfplumber


class ParseError(ValueError):
    pass


@dataclass(frozen=True)
class ProductRecord:
    row_no: int
    registration_no: str
    product_name: str
    holder: str
    manufacturer: str
    status: str
    status_group: str
    category: str
    register_date: str  # ISO 8601
    expiry_date: str  # ISO 8601
    page_no: int


# Columns are located by header text, never by position: DCA404 has an extra
# "No. Rujukan" column that shifts everything after it.
HEADERS = {
    "no.": "row_no",
    "bil.": "row_no",
    "no. pendaftaran mal": "registration_no",
    "nama produk": "product_name",
    "pemegang": "holder",
    "pengilang": "manufacturer",
    "status": "status",
    "kategori": "category",
    "tarikh daftar": "register_date",
    "tarikh luput": "expiry_date",
}
REQUIRED = set(HEADERS.values())
REGISTRATION = re.compile(r"MAL\d{8}[A-Z]{1,6}")


def clean(text: str) -> str:
    text = re.sub(r"\(cid:\d+\)", " ", text)  # unmapped glyphs, e.g. a stray tab
    return re.sub(r"\s+", " ", text).strip()


def join_lines(lines: list[str]) -> str:
    """Undo cell wrapping.

    The PDFs keep a trailing space when a line wrapped at a space and have none
    when a long word was cut, so plain concatenation rebuilds the original text
    ("PHARMACEUTIC" + "ALS SDN." vs "HERBAL " + "SCIENCE").
    """
    return clean("".join(lines))


def parse_date(value: str) -> str:
    value = clean(value)
    if re.fullmatch(r"\d{5}", value):  # raw Excel serial that lost its formatting
        parsed = date(1899, 12, 30) + timedelta(days=int(value))
    else:
        try:
            parsed = datetime.strptime(value.replace("/", "-"), "%d-%m-%Y").date()
        except ValueError:
            raise ParseError(f"unrecognised date {value!r}") from None
    if not 1985 <= parsed.year <= 2100:
        raise ParseError(f"implausible date {value!r}")
    return parsed.isoformat()


def status_group(status: str) -> str:
    """NPRA words the same status several ways; group them for querying."""
    s = status.upper()
    if "RENEWAL" in s:
        return "RENEWAL"
    if s.startswith("COH"):
        return "CHANGE_OF_HOLDER"
    if s.startswith("COS"):
        return "CHANGE_OF_SITE"
    if "PRODUCT APPROVED" in s:
        return "NEW_PRODUCT"
    return "OTHER"


def _cell_text(page_chars: list[dict], box: tuple) -> str:
    x0, top, x1, bottom = box
    lines: list[list[dict]] = []
    for ch in page_chars:
        cx, cy = (ch["x0"] + ch["x1"]) / 2, (ch["top"] + ch["bottom"]) / 2
        if not (x0 <= cx < x1 and top <= cy < bottom):
            continue
        # Same line when the vertical centres are within half a glyph height.
        if lines and abs((lines[-1][0]["top"] + lines[-1][0]["bottom"]) / 2 - cy) < ch["height"] / 2:
            lines[-1].append(ch)
        else:
            lines.append([ch])
    return join_lines(["".join(c["text"] for c in line) for line in lines])


def extract_rows(path: Path) -> list[tuple[int, list[str]]]:
    rows: list[tuple[int, list[str]]] = []
    with pdfplumber.open(path) as pdf:
        for number, page in enumerate(pdf.pages, 1):
            tables = page.find_tables()
            if not tables and (page.extract_text() or "").strip():
                raise ParseError(f"page {number} has text but no table")
            for table in tables:
                for row in table.rows:
                    if not row.cells:
                        continue
                    band = [c for c in page.chars if row.bbox[1] <= (c["top"] + c["bottom"]) / 2 < row.bbox[3]]
                    rows.append((number, [_cell_text(band, c) if c else "" for c in row.cells]))
            page.close()  # release per-page layout cache
    return rows


def build_records(rows: list[tuple[int, list[str]]]) -> list[ProductRecord]:
    columns: dict[str, int] | None = None
    records: list[ProductRecord] = []
    for page_no, cells in rows:
        if not any(cells):
            continue
        header = {HEADERS[c.lower()]: i for i, c in enumerate(cells) if c.lower() in HEADERS}
        if REQUIRED <= header.keys():
            columns = header
            continue
        if columns is None:
            raise ParseError(f"page {page_no}: data before a recognised header: {cells}")
        if len(cells) <= max(columns.values()):
            raise ParseError(f"page {page_no}: row has too few columns: {cells}")
        v = {name: cells[i] for name, i in columns.items()}
        where = f"page {page_no}, row {v['row_no'] or '?'}"
        empty = sorted(k for k, x in v.items() if not x)
        if empty:
            raise ParseError(f"{where}: empty {', '.join(empty)}")
        if not v["row_no"].isdigit():
            raise ParseError(f"{where}: row number is not numeric")
        registration = re.sub(r"\s+", "", v["registration_no"]).upper()
        if not REGISTRATION.fullmatch(registration):
            raise ParseError(f"{where}: bad registration no. {registration!r}")
        try:
            registered, expires = parse_date(v["register_date"]), parse_date(v["expiry_date"])
        except ParseError as exc:
            raise ParseError(f"{where}: {exc}") from None
        if expires <= registered:
            raise ParseError(f"{where}: expiry {expires} is not after registration {registered}")
        status = re.sub(r"\bRE- REGISTRATION", "RE-REGISTRATION", v["status"])
        records.append(ProductRecord(
            row_no=int(v["row_no"]), registration_no=registration,
            product_name=v["product_name"], holder=v["holder"], manufacturer=v["manufacturer"],
            status=status, status_group=status_group(status),
            category=re.sub(r"\s*-\s*", "-", v["category"]),
            register_date=registered, expiry_date=expires, page_no=page_no,
        ))
    # NPRA numbers every row, which gives a free completeness check.
    numbers = [r.row_no for r in records]
    if not numbers:
        raise ParseError("no product rows found")
    if numbers != list(range(1, len(numbers) + 1)):
        raise ParseError(f"row numbers are not 1..{len(numbers)}: rows are missing or out of order")
    return records


def parse_pdf(path: Path) -> list[ProductRecord]:
    return build_records(extract_rows(Path(path)))


MONTHS = ("JANUARI", "FEBRUARI", "MAC", "APRIL", "MEI", "JUN", "JULAI", "OGOS",
          "SEPTEMBER", "OKTOBER", "NOVEMBER", "DISEMBER")


def meeting_date(text: str) -> str | None:
    """ISO date from the heading, e.g. "TARIKH MESYUARAT : 16 JANUARI 2025".

    Only used to label reports, so a missing or odd heading is not an error.
    """
    m = re.search(r"TARIKH\s+MESYUARAT\s*:?\s*(\d{1,2})\s+([A-Z]+)\s+(\d{4})", clean(text).upper())
    try:
        return date(int(m[3]), MONTHS.index(m[2]) + 1, int(m[1])).isoformat() if m else None
    except ValueError:
        return None


def read_meeting_date(path: Path) -> str | None:
    with pdfplumber.open(path) as pdf:
        return meeting_date(pdf.pages[0].extract_text() or "")
