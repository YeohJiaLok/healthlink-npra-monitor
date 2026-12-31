"""SQLite storage. One transaction per document, so a document is all-in or absent."""
from __future__ import annotations

import csv
import sqlite3
from collections import Counter
from dataclasses import astuple, fields
from pathlib import Path

from .parse import ProductRecord

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
  dca_no        INTEGER PRIMARY KEY,
  url           TEXT NOT NULL,
  file_name     TEXT,
  sha256        TEXT,
  status        TEXT NOT NULL CHECK (status IN ('processed','failed')),
  row_count     INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  meeting_date  TEXT,
  version       TEXT,  -- date and size reported by the server
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
-- One row per line of a published document. A registration number may appear
-- again (change of holder, then renewal), so it is not unique by itself.
CREATE TABLE IF NOT EXISTS product_records (
  dca_no          INTEGER NOT NULL REFERENCES documents(dca_no) ON DELETE CASCADE,
  row_no          INTEGER NOT NULL,
  registration_no TEXT NOT NULL,
  product_name    TEXT NOT NULL,
  holder          TEXT NOT NULL,
  manufacturer    TEXT NOT NULL,
  status          TEXT NOT NULL,
  status_group    TEXT NOT NULL,
  category        TEXT NOT NULL,
  register_date   TEXT NOT NULL,
  expiry_date     TEXT NOT NULL,
  page_no         INTEGER NOT NULL,
  PRIMARY KEY (dca_no, row_no)
);
CREATE INDEX IF NOT EXISTS idx_records_registration ON product_records(registration_no, dca_no, row_no);
CREATE INDEX IF NOT EXISTS idx_records_expiry ON product_records(expiry_date);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  finished_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  listed INTEGER NOT NULL, processed INTEGER NOT NULL, failed INTEGER NOT NULL,
  records_added INTEGER NOT NULL, note TEXT
);
-- Exactly one row per registration number: its most recent published entry.
CREATE VIEW IF NOT EXISTS current_products AS
SELECT * FROM (
  SELECT r.*, ROW_NUMBER() OVER (
    PARTITION BY registration_no ORDER BY dca_no DESC, row_no DESC) AS recency
  FROM product_records r
) WHERE recency = 1;
"""
COLUMNS = [f.name for f in fields(ProductRecord)]


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.executescript(SCHEMA)
    existing = [c["name"] for c in conn.execute("PRAGMA table_info(documents)")]
    for column in ("meeting_date", "version"):  # added after the first release
        if column not in existing:
            conn.execute(f"ALTER TABLE documents ADD COLUMN {column} TEXT")
    return conn


def processed_documents(conn: sqlite3.Connection) -> dict[int, sqlite3.Row]:
    return {r["dca_no"]: r for r in conn.execute("SELECT * FROM documents WHERE status = 'processed'")}


def save_document(conn, dca_no: int, url: str, file_name: str, sha256: str,
                  records: list[ProductRecord], version: str | None = None) -> None:
    """Insert or fully replace one document."""
    with conn:
        conn.execute("DELETE FROM product_records WHERE dca_no = ?", (dca_no,))
        conn.execute(
            """INSERT INTO documents (dca_no, url, file_name, sha256, status, row_count, version)
               VALUES (?,?,?,?,'processed',?,?)
               ON CONFLICT(dca_no) DO UPDATE SET url=excluded.url, file_name=excluded.file_name,
                 sha256=excluded.sha256, status='processed', row_count=excluded.row_count, error=NULL, version=excluded.version,
                 updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')""",
            (dca_no, url, file_name, sha256, len(records), version))
        conn.executemany(
            f"INSERT INTO product_records (dca_no,{','.join(COLUMNS)}) VALUES ({','.join('?' * (len(COLUMNS) + 1))})",
            [(dca_no, *astuple(r)) for r in records])


def set_meeting_date(conn, dca_no: int, value: str | None) -> None:
    with conn:
        conn.execute("UPDATE documents SET meeting_date = ? WHERE dca_no = ?", (value, dca_no))


def mark_unchanged(conn, dca_no: int, url: str, version: str | None) -> None:
    """The same file, perhaps under a new address or date."""
    with conn:
        conn.execute("UPDATE documents SET url = ?, version = ?, error = NULL WHERE dca_no = ?", (url, version, dca_no))


def row_changes(conn, dca_no: int, records: list[ProductRecord]) -> tuple[int, int]:
    """(rows added, rows removed) against the stored document. An edited row counts as both."""
    cols = [c for c in COLUMNS if c not in ("row_no", "page_no")]
    old = Counter(tuple(r) for r in conn.execute(
        f"SELECT {','.join(cols)} FROM product_records WHERE dca_no = ?", (dca_no,)))
    new = Counter(tuple(getattr(r, c) for c in cols) for r in records)
    return sum((new - old).values()), sum((old - new).values())


def save_failure(conn, dca_no: int, url: str, error: str) -> None:
    """Record a failure without discarding a good earlier version."""
    with conn:
        conn.execute(
            """INSERT INTO documents (dca_no, url, status, error) VALUES (?,?,'failed',?)
               ON CONFLICT(dca_no) DO UPDATE SET error=excluded.error,
                 updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now')""",
            (dca_no, url, error[:1000]))


def save_run(conn, listed: int, processed: int, failed: int, added: int, note: str = "") -> None:
    with conn:
        conn.execute("INSERT INTO runs (listed,processed,failed,records_added,note) VALUES (?,?,?,?,?)",
                     (listed, processed, failed, added, note))


def _csv_safe(value):
    """Stop spreadsheet apps treating scraped text as a formula."""
    return "'" + value if isinstance(value, str) and value[:1] in ("=", "+", "-", "@") else value


def export_csv(conn, out: Path, current_only: bool = False, limit: int | None = None) -> int:
    cols = ["dca_no", *COLUMNS]
    source = "current_products" if current_only else "product_records"
    sql = f"SELECT {','.join(cols)} FROM {source} ORDER BY dca_no DESC, row_no"
    rows = conn.execute(sql + " LIMIT ?", (-1 if limit is None else limit,)).fetchall()
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8-sig") as fh:
        writer = csv.writer(fh)
        writer.writerow(cols)
        writer.writerows([_csv_safe(v) for v in row] for row in rows)
    return len(rows)
