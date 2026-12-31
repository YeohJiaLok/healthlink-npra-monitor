from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from pathlib import Path

from . import db, discover, pipeline, report as excel
from .problems import explain

log = logging.getLogger("npra")


def report(args, ok: bool, **details) -> None:
    """One JSON line on stdout for schedulers such as n8n; the log goes to stderr."""
    if args.json:
        print(json.dumps({"ok": ok, **details}), flush=True)


def failed(args, exc: Exception, code: int) -> int:
    why = explain(exc)
    log.error("%(problem)s: %(error)s. %(what_to_do)s", why)
    report(args, False, **why)
    return code


def run_once(args, recheck: bool) -> int:
    try:
        if args.command == "check":
            found = pipeline.check(args.data, args.since, headless=not args.headed)
            log.info("%(listed)d listed, %(stored)d stored, %(new)d new", found)
            report(args, True, **found)
            return 0
        r = pipeline.sync(args.data, args.since, recheck=recheck, headless=not args.headed)
    except pipeline.AlreadyRunning as exc:
        log.warning("%s", exc)
        report(args, True, saved=[], failed=[], records=0, note=str(exc))
        return 0
    except (discover.SiteChangedError, discover.DownloadError) as exc:
        return failed(args, exc, 2)
    report(args, not r.failed, saved=[f"DCA{n}" for n in r.processed],
           failed=[f"DCA{n}" for n in r.failed], records=r.records, warnings=r.warnings,
           **({"problem": "Some documents were not stored",
               "error": "Not stored: " + ", ".join(f"DCA{n}" for n in r.failed),
               "what_to_do": "The next run tries them again. The Checks sheet of the report shows each reason."}
              if r.failed else {}))
    log.info("Done: %d new/updated documents, %d records, %d failed",
             len(r.processed), r.records, len(r.failed))
    return 1 if r.failed else 0


def main() -> int:
    p = argparse.ArgumentParser(prog="npra", description=__doc__)
    p.add_argument("--data", type=Path, default=Path("data"), help="folder for the database and PDFs")
    sub = p.add_subparsers(dest="command", required=True)
    for name, text in (("check", "say what is new without downloading it"),
                       ("backfill", "fetch everything since DCA404"),
                       ("monitor", "fetch only what is new; safe to schedule")):
        c = sub.add_parser(name, help=text)
        c.add_argument("--since", type=int, default=discover.FIRST_DCA, metavar="DCA")
        c.add_argument("--headed", action="store_true", help="show the browser")
        c.add_argument("--json", action="store_true", help="print the result as JSON")
        if name != "check":
            c.add_argument("--recheck", action="store_true",
                           help="re-download known documents and replace any that NPRA has revised")
        if name == "monitor":
            c.add_argument("--every-hours", type=float, help="keep running instead of using cron")
    s = sub.add_parser("status", help="summarise the database")
    s.add_argument("--json", action="store_true", help="print the totals as JSON")
    x = sub.add_parser("report", help="write the Excel report")
    x.add_argument("out", type=Path, nargs="?", help="default: reports/ in the data folder")
    x.add_argument("--json", action="store_true", help="print the highlights as JSON")
    e = sub.add_parser("export", help="write CSV")
    e.add_argument("out", type=Path)
    e.add_argument("--current", action="store_true", help="latest entry per registration no.")
    e.add_argument("--limit", type=int)
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("pdfminer").setLevel(logging.ERROR)

    if args.command in ("check", "backfill", "monitor"):
        every = getattr(args, "every_hours", None)
        if every is None:
            try:
                return run_once(args, getattr(args, "recheck", False))
            except Exception as exc:
                log.error("Details:", exc_info=True)
                return failed(args, exc, 3)
        if every < 1:
            p.error("--every-hours must be at least 1")
        while True:
            try:
                run_once(args, args.recheck)
            except Exception as exc:  # one bad day must not end the schedule
                failed(args, exc, 3)
            time.sleep(every * 3600)

    conn = db.connect(args.data / "npra.sqlite")
    if args.command == "report":
        try:
            highlights = excel.build(conn, args.data, args.out)
        except Exception as exc:
            return failed(args, exc, 3)
        report(args, True, **highlights)
        log.info("%(products)d products, %(checks_passed)d of %(checks_total)d checks passed -> %(file)s", highlights)
        return 0
    if args.command == "export":
        print(f"{db.export_csv(conn, args.out, args.current, args.limit)} rows -> {args.out}")
        return 0
    if args.json:
        docs, latest, total = conn.execute(
            """SELECT COUNT(*), MAX(dca_no), (SELECT COUNT(*) FROM product_records)
               FROM documents WHERE status = 'processed'""").fetchone()
        report(args, True, documents=docs, latest=f"DCA{latest}" if latest else None, records=total)
        return 0
    for d in conn.execute("SELECT * FROM documents ORDER BY dca_no"):
        print(f"DCA{d['dca_no']}  {d['status']:<9} {d['row_count']:>4} rows  {d['error'] or ''}")
    total, unique = conn.execute(
        "SELECT (SELECT COUNT(*) FROM product_records), (SELECT COUNT(*) FROM current_products)").fetchone()
    print(f"{total} records, {unique} distinct registration numbers")
    for g, n in conn.execute("SELECT status_group, COUNT(*) FROM product_records GROUP BY 1 ORDER BY 2 DESC"):
        print(f"  {g:<18} {n}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
