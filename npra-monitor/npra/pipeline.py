"""One idempotent sync, used by both the backfill and the recurring monitor."""
from __future__ import annotations

import fcntl
import hashlib
import logging
import os
import time
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from . import db, discover
from .parse import parse_pdf, read_meeting_date

log = logging.getLogger("npra")


@dataclass
class Result:
    listed: int = 0
    processed: list[int] = field(default_factory=list)
    failed: list[int] = field(default_factory=list)
    records: int = 0
    warnings: list[str] = field(default_factory=list)


class AlreadyRunning(RuntimeError):
    pass


@contextmanager
def single_instance(data_dir: Path):
    """Overlapping cron runs must not race; the OS drops the lock on a crash."""
    data_dir.mkdir(parents=True, exist_ok=True)
    with (data_dir / ".lock").open("w") as fh:
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise AlreadyRunning("another run is in progress") from None
        yield


def _write_atomic(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    tmp.write_bytes(body)
    os.replace(tmp, path)


def look(context, since: int, known) -> tuple[list, dict, list, list[str]]:
    """Read the page: (links, file versions, links to fetch, warnings).

    To fetch: new documents, and stored ones with another address, date or size.
    """
    links = discover.list_documents(context, since)
    listed, stored = {l.dca_no for l in links}, {n for n in known if n >= since}
    if stored and max(listed, default=0) < max(stored):
        raise discover.SiteChangedError(f"DCA{max(stored)} is stored but no longer on the NPRA page")
    warnings = [l.note for l in links if l.note]
    if removed := stored - listed:
        warnings.append("No longer on the NPRA page (kept in the database): " + _names(removed))
    if gaps := set(range(min(listed), max(listed) + 1)) - listed - stored if listed else set():
        warnings.append("Never seen on the NPRA page: " + _names(gaps))
    for text in warnings:
        log.warning(text)
    versions = {l.dca_no: discover.version(context, l) for l in links}
    todo = [l for l in links if l.dca_no not in known or known[l.dca_no]["url"] != l.url
            or versions[l.dca_no] not in (None, known[l.dca_no]["version"])]
    return links, versions, todo, warnings


def _names(numbers) -> str:
    return ", ".join(f"DCA{n}" for n in sorted(numbers))


def check(data_dir: Path, since: int = discover.FIRST_DCA, headless: bool = True) -> dict:
    """Look at the site and report what a sync would fetch, without fetching it."""
    conn = db.connect(data_dir / "npra.sqlite")
    try:
        known = db.processed_documents(conn)
        with discover.browser_context(headless) as context:
            links, _, todo, warnings = look(context, since, known)
        waiting = ["Waiting to be saved: " + _names(l.dca_no for l in todo)] if todo else []
        db.save_run(conn, len(links), 0, 0, 0, "; ".join(warnings + waiting)[:500])
    except Exception as exc:  # keep it in the run history, as sync does
        db.save_run(conn, 0, 0, 0, 0, f"aborted: {exc}"[:500])
        raise
    finally:
        conn.close()
    return {"listed": len(links), "stored": len(known), "new": len(todo),
            "documents": [f"DCA{l.dca_no}" for l in todo],
            "replaced": [f"DCA{l.dca_no}" for l in todo if l.dca_no in known], "warnings": warnings}


def label_meeting(conn, dca_no: int, path: Path) -> None:
    try:
        db.set_meeting_date(conn, dca_no, read_meeting_date(path))
    except Exception as exc:  # a label for reports; never lose a document over it
        log.warning("DCA%d: no meeting date (%s)", dca_no, exc)


def sync(data_dir: Path, since: int = discover.FIRST_DCA, recheck: bool = False,
         delay: float = 1.0, headless: bool = True, workers: int | None = None) -> Result:
    result = Result()
    with single_instance(data_dir):
        conn = db.connect(data_dir / "npra.sqlite")
        try:
            known = db.processed_documents(conn)
            pending = []
            with discover.browser_context(headless) as context:
                links, versions, todo, result.warnings = look(context, since, known)
                result.listed = len(links)
                if recheck:
                    todo = links
                log.info("%d documents listed, %d to fetch", len(links), len(todo))
                for i, link in enumerate(todo):
                    if i:
                        time.sleep(delay)  # stay polite to a public service
                    try:
                        body = discover.download(context, link)
                    except discover.DownloadError as exc:
                        log.error("%s", exc)
                        db.save_failure(conn, link.dca_no, link.url, str(exc))
                        result.failed.append(link.dca_no)
                        continue
                    digest = hashlib.sha256(body).hexdigest()
                    if link.dca_no in known and known[link.dca_no]["sha256"] == digest:
                        db.mark_unchanged(conn, link.dca_no, link.url, versions[link.dca_no])
                        continue
                    # The hash in the name keeps earlier versions of a revised PDF.
                    path = data_dir / "pdfs" / f"DCA{link.dca_no}-{digest[:12]}.pdf"
                    _write_atomic(path, body)
                    log.info("Downloaded DCA%d (%d KB)", link.dca_no, len(body) // 1024)
                    pending.append((link, path, digest))

            if pending:
                size = min(len(pending), workers or max(1, (os.cpu_count() or 2) - 2))
                with ProcessPoolExecutor(size) as pool:
                    futures = [(p, pool.submit(parse_pdf, p[1])) for p in pending]
                    for (link, path, digest), future in futures:
                        try:
                            records = future.result()
                        except Exception as exc:  # isolate one bad PDF from the rest
                            log.error("DCA%d not stored: %s", link.dca_no, exc)
                            db.save_failure(conn, link.dca_no, link.url, str(exc))
                            result.failed.append(link.dca_no)
                            continue
                        if link.dca_no in known:
                            added, removed = db.row_changes(conn, link.dca_no, records)
                            result.warnings.append(f"NPRA replaced DCA{link.dca_no}: rows added {added}, rows removed {removed} (an edited row counts as both)")
                            log.warning(result.warnings[-1])
                        db.save_document(conn, link.dca_no, link.url, path.name, digest, records, versions[link.dca_no])
                        label_meeting(conn, link.dca_no, path)
                        result.processed.append(link.dca_no)
                        result.records += len(records)
                        log.info("Stored DCA%d: %d records", link.dca_no, len(records))
            db.save_run(conn, result.listed, len(result.processed), len(result.failed), result.records,
                        "; ".join(result.warnings)[:500])
        except Exception as exc:
            db.save_run(conn, result.listed, len(result.processed), len(result.failed), result.records,
                        f"aborted: {exc}"[:500])
            raise
        finally:
            conn.close()
    return result
