"""The Excel report: a summary to read, lists to filter, and proof that the data is sound.

Totals are live formulas over the "All records" sheet. Each is written with its
value as well, so previews that do not calculate still show the numbers.
"""
from __future__ import annotations

import os
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

import xlsxwriter

from . import db, discover
from .parse import read_meeting_date

SOON = 180  # days
CHANGES = {"NEW_PRODUCT": "New product", "RENEWAL": "Renewal", "CHANGE_OF_HOLDER": "Change of holder",
           "CHANGE_OF_SITE": "Change of site", "OTHER": "Other"}
COLOURS = {"New product": "#0563C1", "Renewal": "#EB6834", "Change of holder": "#1BAA8A",
           "Change of site": "#8A5BD0", "Other": "#666666"}
NAVY, BLUE, PALE, LINE, INK, MUTED = "#0C2A66", "#0563C1", "#EFF4FC", "#D9E2F0", "#191919", "#5B6472"
RECORD_COLUMNS = [("Document", 11), ("Meeting date", 13), ("Row", 7), ("Registration no.", 18), ("Product", 46),
                  ("Holder", 38), ("Manufacturer", 44), ("Change", 18), ("Product group", 22), ("Category", 44),
                  ("Status as published", 32), ("Registered", 13), ("Expires", 13), ("Latest entry", 13)]


def _day(iso):
    return datetime.strptime(iso, "%Y-%m-%d") if iso else None


def _local(utc: str) -> datetime:
    return datetime.strptime(utc, "%Y-%m-%dT%H:%M:%SZ") + timedelta(hours=8)  # Malaysia time


def load(conn, data_dir: Path) -> tuple[list[dict], list[dict], list[dict]]:
    # Documents stored before meeting dates were recorded get theirs from the saved PDF.
    for d in conn.execute("SELECT dca_no, file_name FROM documents WHERE meeting_date IS NULL AND file_name IS NOT NULL").fetchall():
        pdf = data_dir / "pdfs" / d["file_name"]
        if pdf.exists():
            db.set_meeting_date(conn, d["dca_no"], read_meeting_date(pdf))
    documents = [dict(r) for r in conn.execute("SELECT * FROM documents ORDER BY dca_no")]
    records = [dict(r) for r in conn.execute(
        """SELECT r.*, d.meeting_date, c.dca_no IS NOT NULL AS latest FROM product_records r
           JOIN documents d USING (dca_no) LEFT JOIN current_products c USING (dca_no, row_no)
           ORDER BY r.dca_no DESC, r.row_no""")]
    for r in records:
        r["change"], r["grp"] = CHANGES[r["status_group"]], r["category"].split("-")[0].capitalize()
    return documents, records, [dict(r) for r in conn.execute("SELECT * FROM runs ORDER BY id DESC LIMIT 20")]


def checks(documents, records, runs, today: date) -> list[tuple[str, str, bool]]:
    """(what is checked, what was found, passed)"""
    stored = [d for d in documents if d["status"] == "processed"]
    numbers = {d["dca_no"] for d in stored}
    missing = sorted(set(range(min(numbers), max(numbers) + 1)) - numbers)
    problems = [f"DCA{d['dca_no']}" for d in documents if d["error"]]
    if runs and runs[0]["note"]:
        problems.append(runs[0]["note"])
    per_document = Counter(r["dca_no"] for r in records)
    different = [f"DCA{d['dca_no']}" for d in stored if per_document[d["dca_no"]] != d["row_count"]]
    needed = ("registration_no", "product_name", "holder", "manufacturer", "status", "category", "register_date", "expiry_date")
    blanks = sum(not r[k] for r in records for k in needed)
    dates = sum(r["expiry_date"] <= r["register_date"] for r in records)
    unknown = sum(r["status_group"] == "OTHER" for r in records)
    latest, before = stored[-1]["row_count"], [d["row_count"] for d in stored[:-1]]
    usual = sum(before) / len(before) if before else latest
    good = next((r for r in runs if not r["failed"] and not (r["note"] or "").startswith("aborted")), None)
    age = (today - _local(good["finished_at"]).date()).days if good else None
    return [
        ("No document number is missing", ", ".join(f"DCA{n}" for n in missing) or f"All {len(numbers)} from DCA{min(numbers)} to DCA{max(numbers)}", not missing),
        ("No document has an unresolved problem", "; ".join(problems) or "None", not problems),
        ("Every row read from a PDF is stored", ", ".join(different) or f"{len(records):,} of {sum(d['row_count'] for d in stored):,} rows", not different),
        ("No required field is empty", f"{blanks} empty", not blanks),
        ("Every expiry date is after its registration date", f"{dates} wrong", not dates),
        ("Every NPRA status is recognised", f"{unknown} unknown", not unknown),
        ("The latest document has a normal size", f"{latest:,} rows, average {usual:,.0f}", usual * .5 <= latest <= usual * 2),
        ("The monitor ran successfully in the last 2 days", "Never" if age is None else "Today" if age <= 0 else "Yesterday" if age == 1 else f"{age} days ago", age is not None and age <= 2),
    ]


def build(conn, data_dir: Path, out: Path | None = None, today: date | None = None) -> dict:
    today = today or (datetime.utcnow() + timedelta(hours=8)).date()
    documents, records, runs = load(conn, data_dir)
    if not records:
        raise ValueError("The database is empty. Run the backfill first.")
    stored = [d for d in documents if d["status"] == "processed"]
    last = stored[-1]
    results = checks(documents, records, runs, today)
    out = Path(out) if out else data_dir / "reports" / f"NPRA-report-DCA{last['dca_no']}.xlsx"
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    try:
        highlights = _write(tmp, stored, documents, records, runs, results, today)
        os.replace(tmp, out)  # never leave a half-written report
    finally:
        if tmp.exists():
            tmp.unlink()
    return {"file": str(out.resolve()), "document": f"DCA{last['dca_no']}", "meeting_date": last["meeting_date"], **highlights,
            "checks_passed": sum(ok for *_, ok in results), "checks_total": len(results),
            "to_review": [name for name, _, ok in results if not ok]}


def _write(path, stored, documents, records, runs, results, today) -> dict:
    wb = xlsxwriter.Workbook(str(path), {"strings_to_formulas": False, "strings_to_urls": False, "strings_to_numbers": False})
    wb.set_properties({"title": "NPRA product approvals", "comments": f"Source: {discover.TARGET_URL}"})
    cache = {}

    def F(**kw):
        key = tuple(sorted(kw.items()))
        if key not in cache:
            cache[key] = wb.add_format({"font_name": "Arial", "font_size": 10, "font_color": INK, "valign": "vcenter", **kw})
        return cache[key]
    wb.formats[0].set_font_name("Arial"); wb.formats[0].set_font_size(10)
    DATE, NUM, DOC = {"num_format": "d mmm yyyy", "align": "left"}, {"num_format": "#,##0"}, {"num_format": '"DCA"0', "align": "left"}
    ROW, TOTAL = {"num_format": "0", "align": "left"}, {**NUM, "bold": True}
    line = dict(bottom=1, bottom_color=LINE)
    HEAD = dict(bold=True, font_color="#FFFFFF", bg_color=NAVY, border=1, border_color=NAVY)

    names = ["Summary", "Latest document", "Expiring soon", "Meetings", "All records", "Checks", "About"]
    S = {n: wb.add_worksheet(n) for n in names}
    for n, ws in S.items():
        ws.hide_gridlines(2); ws.set_landscape(); ws.set_paper(9); ws.fit_to_pages(1, 0); ws.set_margins(.4, .4, .5, .6)
        ws.set_footer("&L&8NPRA product approvals&C&8&A&R&8Page &P of &N")
        ws.set_tab_color(NAVY if n == "Summary" else BLUE if n in names[1:5] else "#9AA6B8")

    def title(ws, text, note, width):
        ws.set_row(0, 30); ws.set_row(1, 20)
        for c in range(width):
            ws.write_blank(0, c, None, F(bg_color=NAVY)); ws.write_blank(1, c, None, F(bg_color=NAVY))
        ws.write_string(0, 0, text, F(bold=True, font_size=16, font_color="#FFFFFF", bg_color=NAVY, indent=1))
        ws.write_string(1, 0, note, F(font_color="#D5E1F5", bg_color=NAVY, indent=1))

    def table(ws, name, top, columns, rows, formats):
        for c, (_, w) in enumerate(columns):
            ws.set_column(c, c, w)
        ws.set_row(top, 22)
        ws.add_table(top, 0, top + max(len(rows), 1), len(columns) - 1, {
            "name": name, "style": None,
            "columns": [{"header": h, "header_format": F(**HEAD, align="right" if formats.get(h) in (NUM, TOTAL) else "left"), "format": F(**line, **formats.get(h, {}))} for h, _ in columns]})
        for r, row in enumerate(rows, top + 1):
            for c, value in enumerate(row):
                fmt = F(**line, **formats.get(columns[c][0], {}))
                if isinstance(value, tuple): ws.write_formula(r, c, value[0], fmt, value[1])
                elif isinstance(value, str): ws.write_string(r, c, value, fmt)
                elif value is None: ws.write_blank(r, c, None, fmt)
                else: ws.write(r, c, value, fmt)
        ws.freeze_panes(top + 1, 0); ws.repeat_rows(top)

    last, doc = stored[-1], stored[-1]["dca_no"]
    when = _day(last["meeting_date"])
    dated = f"DCA{doc}" + (f", meeting of {when.day} {when:%B %Y}" if when else "")
    in_doc = Counter((r["dca_no"], r["change"]) for r in records)
    kinds = [k for k in CHANGES.values() if k != "Other" or any(r["change"] == k for r in records)]
    current = [r for r in records if r["latest"]]
    limit = (today + timedelta(days=SOON)).isoformat()
    soon = sorted((r for r in current if r["expiry_date"] <= limit), key=lambda r: (r["expiry_date"] < today.isoformat(), r["expiry_date"], r["product_name"]))
    ahead = [r for r in soon if r["expiry_date"] >= today.isoformat()]

    # All records
    ws = S["All records"]
    title(ws, "All records", f"{len(records):,} rows, exactly as published, newest document first. Filter with the arrows.", len(RECORD_COLUMNS))
    table(ws, "Records", 3, RECORD_COLUMNS, [
        [r["dca_no"], _day(r["meeting_date"]), r["row_no"], r["registration_no"], r["product_name"], r["holder"], r["manufacturer"],
         r["change"], r["grp"], r["category"], r["status"], _day(r["register_date"]), _day(r["expiry_date"]), "Yes" if r["latest"] else "No"]
        for r in records], {"Document": DOC, "Row": ROW, "Meeting date": DATE, "Registered": DATE, "Expires": DATE})

    # Latest document
    ws, cols = S["Latest document"], [("Row", 7), ("Registration no.", 18), ("Product", 50), ("Change", 18), ("Product group", 22),
                                      ("Holder", 40), ("Manufacturer", 46), ("Registered", 13), ("Expires", 13)]
    rows = [[r["row_no"], r["registration_no"], r["product_name"], r["change"], r["grp"], r["holder"], r["manufacturer"],
             _day(r["register_date"]), _day(r["expiry_date"])]
            for r in sorted((r for r in records if r["dca_no"] == doc), key=lambda r: (kinds.index(r["change"]), r["row_no"]))]
    title(ws, f"Latest document: {dated}", f"{len(rows):,} entries, new products first.", len(cols))
    table(ws, "Latest", 3, cols, rows, {"Row": ROW, "Registered": DATE, "Expires": DATE})
    ws.conditional_format(4, 3, 3 + len(rows), 3, {"type": "cell", "criteria": "==", "value": '"New product"',
                                                   "format": wb.add_format({"bold": True, "font_color": BLUE})})

    # Expiring soon
    ws, cols = S["Expiring soon"], [("Expires", 13), ("Days left", 11), ("When", 18), ("Registration no.", 18), ("Product", 50),
                                    ("Product group", 22), ("Holder", 42), ("Last seen in", 13)]
    title(ws, "Expiring soon", f"Latest known expiry within {SOON} days, then those already passed. A later renewal may not be published yet: "
          "check NPRA's QUEST3 before acting.", len(cols))
    rows = []
    for i, r in enumerate(soon, 5):
        left = (date.fromisoformat(r["expiry_date"]) - today).days
        rows.append([_day(r["expiry_date"]), (f"=A{i}-ReportDate", left),
                     (f'=IF(B{i}<0,"Expired",IF(B{i}<=90,"Within 90 days","91 to {SOON} days"))',
                      "Expired" if left < 0 else "Within 90 days" if left <= 90 else f"91 to {SOON} days"),
                     r["registration_no"], r["product_name"], r["grp"], r["holder"], r["dca_no"]])
    table(ws, "Expiring", 3, cols, rows, {"Expires": DATE, "Days left": ROW, "Last seen in": DOC})
    for word, ink, fill in (("Expired", "#9B1C1C", "#FDE8E8"), ("Within 90 days", "#7A4B00", "#FFF1D6")):
        ws.conditional_format(4, 2, 4 + len(rows), 2, {"type": "cell", "criteria": "==", "value": f'"{word}"',
                                                       "format": wb.add_format({"font_color": ink, "bg_color": fill})})

    # Meetings
    ws = S["Meetings"]
    cols = [("Document", 12), ("Meeting date", 14), ("Label", 12)] + [(k, 18) for k in kinds] + [("Total", 12), ("Source PDF", 16)]
    title(ws, "Totals by meeting", "One line per NPRA document, counted from the All records sheet.", len(cols))
    rows, end = [], chr(ord("D") + len(kinds) - 1)
    for i, d in enumerate(stored, 5):
        m, total = _day(d["meeting_date"]), sum(in_doc[d["dca_no"], k] for k in kinds)
        rows.append([d["dca_no"], m, f"{m.day} {m:%b %y}" if m else f"DCA{d['dca_no']}"]
                    + [(f"=COUNTIFS(Records[Document],$A{i},Records[Change],{chr(ord('D') + j)}$4)", in_doc[d["dca_no"], k]) for j, k in enumerate(kinds)]
                    + [(f"=SUM(D{i}:{end}{i})", total), "Open PDF"])
    table(ws, "Meetings", 3, cols, rows, {"Document": DOC, "Meeting date": DATE, "Total": TOTAL, **{k: NUM for k in kinds}})
    for i, d in enumerate(stored, 4):
        ws.write_url(i, len(cols) - 1, d["url"], F(font_color=BLUE, underline=1, **line), "Open PDF")
    first, final = 4, 3 + len(stored)

    # Checks
    ws = S["Checks"]
    for c, w in enumerate((52, 46, 14, 14, 14)): ws.set_column(c, c, w)
    title(ws, "Checks and run history", "Checked automatically each time this report is made. Times are Malaysia time.", 5)
    for c, h in enumerate(("Check", "Found", "Result")): ws.write(3, c, h, F(**HEAD))
    for i, (name, found, ok) in enumerate(results, 4):
        ws.write_string(i, 0, name, F(**line)); ws.write_string(i, 1, found, F(text_wrap=True, **line))
        ws.write_string(i, 2, "OK" if ok else "Review", F(bold=True, font_color="#006C10" if ok else "#9B1C1C", bg_color="#E7F6EA" if ok else "#FDE8E8", align="center", **line))
    row = 5 + len(results)
    ws.write(row, 0, "Documents with a problem", F(bold=True, font_size=12, font_color=NAVY)); row += 1
    bad = [d for d in documents if d["error"]]
    for d in bad:
        ws.write_string(row, 0, f"DCA{d['dca_no']}", F(**line)); ws.write_string(row, 1, d["error"], F(text_wrap=True, **line)); row += 1
    if not bad: ws.write(row, 0, "None", F(font_color=MUTED)); row += 1
    row += 1
    ws.write(row, 0, "Last 20 runs", F(bold=True, font_size=12, font_color=NAVY)); row += 1
    for c, h in enumerate(("Result", "Finished", "Listed", "Saved", "Failed")): ws.write(row, c, h, F(**HEAD, align="right" if c > 1 else "left"))
    for r in runs:
        row += 1
        note = r["note"] or ""
        text = ("Stopped: " + note[9:]) if note.startswith("aborted: ") else f"{r['failed']} document(s) failed" if r["failed"] else \
            f"Saved {r['records_added']:,} records" if r["processed"] else "Nothing new" if not note else ""
        if note and not note.startswith("aborted: "):
            text = f"{text}. {note}".lstrip(". ")
        ws.write_string(row, 0, text, F(text_wrap=True, **line))
        ws.write_datetime(row, 1, _local(r["finished_at"]), F(num_format="d mmm yyyy, h:mm AM/PM", align="left", **line))
        for c, k in enumerate(("listed", "processed", "failed"), 2): ws.write_number(row, c, r[k], F(**line))

    # About
    ws = S["About"]; ws.set_column(0, 0, 24); ws.set_column(1, 1, 110)
    title(ws, "About this report", "What the numbers mean and where they come from.", 2)
    for i, (k, v) in enumerate([
        ("Report date", None), ("Latest document", None), ("Source", discover.TARGET_URL),
        ("What is covered", f"Products in the NPRA approval documents from DCA{stored[0]['dca_no']} onwards. It is not the full NPRA product register."),
        ("Products", "Distinct registration numbers. If one appears several times, its latest entry counts (\"Latest entry\" = Yes)."),
        ("Change", "NPRA words the same status in several ways. The original text is kept in \"Status as published\"."),
        ("Product group", "The part of the NPRA category before the first dash."),
        ("Expiring soon", f"Uses the latest entry of each product. The limit is {SOON} days from the report date."),
        ("Holder names", "Counted as published. Different spellings of one company count separately."),
        ("Totals", "Totals on Summary and Meetings are formulas over All records. The checks were measured when the report was made."),
    ], 3):
        ws.write_string(i, 0, k, F(bold=True, valign="top", **line))
        if v: ws.write_string(i, 1, v, F(text_wrap=True, valign="top", **line))
    ws.write_datetime(3, 1, datetime.combine(today, datetime.min.time()), F(**DATE, **line))
    ws.write_formula(4, 1, "=MAX(Records[Document])", F(**DOC, **line), doc)
    wb.define_name("ReportDate", "=About!$B$4"); wb.define_name("LatestDoc", "=About!$B$5")

    # Summary
    ws = S["Summary"]; ws.set_column(0, 0, 2); ws.set_column(1, 12, 12.3); ws.set_column(13, 13, 2); ws.fit_to_pages(1, 1); ws.center_horizontally()
    for r in range(3):
        for c in range(14): ws.write_blank(r, c, None, F(bg_color=NAVY))
    ws.set_row(0, 34); ws.set_row(1, 20); ws.set_row(2, 8)
    ws.write_string(0, 1, "NPRA product approvals", F(bold=True, font_size=20, font_color="#FFFFFF", bg_color=NAVY))
    ws.write_string(1, 1, f"Up to {dated}   |   Report made {today.day} {today:%B %Y}", F(font_color="#D5E1F5", bg_color=NAVY))
    passed = sum(ok for *_, ok in results)
    new, renewed = in_doc[doc, "New product"], in_doc[doc, "Renewal"]
    cards = [
        ("Products tracked", '=COUNTIFS(Records[Latest entry],"Yes")', len(current), f"from {len(stored)} NPRA documents"),
        (f"New products in DCA{doc}", '=COUNTIFS(Records[Document],LatestDoc,Records[Change],"New product")', new, f"and {renewed:,} renewals"),
        (f"Expiring in {SOON} days", f'=COUNTIFS(Records[Latest entry],"Yes",Records[Expires],">="&ReportDate,Records[Expires],"<="&ReportDate+{SOON})',
         len(ahead), "listed in Expiring soon"),
        ("Data checks passed", f'=COUNTIF(Checks!C5:C{4 + len(results)},"OK")&" of "&ROWS(Checks!C5:C{4 + len(results)})',
         f"{passed} of {len(results)}", "details in Checks"),
    ]
    ws.set_row(3, 10); ws.set_row(4, 22); ws.set_row(5, 36); ws.set_row(6, 20); ws.set_row(7, 12)
    for i, (label, formula, value, note) in enumerate(cards):
        c = 1 + i * 3
        good = i < 3 or passed == len(results)
        side = dict(bg_color=PALE, left=5, left_color=BLUE if good else "#DC3C3D", indent=1, align="left")
        ws.merge_range(4, c, 4, c + 2, label, F(font_color=MUTED, **side))
        big = F(bold=True, font_size=24, font_color=NAVY, num_format="#,##0", **side)
        ws.merge_range(5, c, 5, c + 2, "", big); ws.write_formula(5, c, formula, big, value)
        ws.merge_range(6, c, 6, c + 2, note, F(font_color=MUTED, font_size=9, **side))
    section = F(bold=True, font_size=12, font_color=NAVY, bottom=1, bottom_color=LINE)

    def heading(r, c1, c2, text): ws.set_row(r, 22); ws.merge_range(r, c1, r, c2, text, section)
    heading(8, 1, 7, "Approvals by NPRA meeting"); heading(8, 9, 12, f"New products in DCA{doc} by group")
    font = {"name": "Arial", "size": 9, "color": "#666666"}
    chart = wb.add_chart({"type": "column", "subtype": "stacked"})
    for j, k in enumerate(kinds, 3):
        chart.add_series({"name": ["Meetings", 3, j], "categories": ["Meetings", first, 2, final, 2], "values": ["Meetings", first, j, final, j],
                          "fill": {"color": COLOURS[k]}, "border": {"color": "#FFFFFF", "width": .75}, "gap": 45})
    chart.set_legend({"position": "top", "font": font}); chart.set_chartarea({"border": {"none": True}})
    chart.set_x_axis({"num_font": {**font, "rotation": -45}, "line": {"color": "#C2C2C2"}, "major_tick_mark": "none"})
    chart.set_y_axis({"num_font": font, "num_format": "#,##0", "major_gridlines": {"visible": True, "line": {"color": "#E7E7E7", "width": .75}}, "line": {"none": True}})
    chart.set_size({"width": 640, "height": 330}); ws.insert_chart(9, 1, chart, {"description": "Stacked columns: approvals by meeting and type of change", "object_position": 2})

    top = 27
    heading(top, 1, 7, f"What changed in DCA{doc}"); heading(top, 9, 12, "Most new products, last 12 documents")
    th = F(bold=True, font_color=MUTED, font_size=9, **line); thr = F(bold=True, font_color=MUTED, font_size=9, align="right", **line)
    td, tn = F(**line), F(num_format="#,##0", **line)
    ws.merge_range(top + 1, 1, top + 1, 4, "Change", th)
    for c, h in ((5, f"DCA{doc}"), (6, "Previous"), (7, "Average")): ws.write(top + 1, c, h, thr)
    previous = stored[-2]["dca_no"] if len(stored) > 1 else 0
    for i, k in enumerate(kinds + ["Total"]):
        r, total = top + 2 + i, k == "Total"
        a, b = td if not total else F(bold=True, **line), tn if not total else F(bold=True, num_format="#,##0", **line)
        ws.merge_range(r, 1, r, 4, k, a)
        span = f"{{0}}{top + 3}:{{0}}{top + 2 + len(kinds)}"
        cells = [(f"=SUM({span.format(L)})" for L in "FGH")] if total else None
        vals = [sum(in_doc[n, x] for x in kinds) if total else in_doc[n, k] for n in (doc, previous)]
        vals.append(sum(sum(in_doc[d["dca_no"], x] for x in (kinds if total else [k])) for d in stored) / len(stored))
        L = chr(ord("D") + kinds.index(k)) if not total else ""
        formulas = list(cells[0]) if total else [
            f"=INDEX(Meetings!{L}{first + 1}:{L}{final + 1},{len(stored)})",
            f"=INDEX(Meetings!{L}{first + 1}:{L}{final + 1},{len(stored) - 1})" if previous else "=0",
            f"=AVERAGE(Meetings!{L}{first + 1}:{L}{final + 1})"]
        for c in range(3): ws.write_formula(r, 5 + c, formulas[c], b, vals[c])

    since = stored[-12:][0]["dca_no"]
    ws.merge_range(top + 1, 9, top + 1, 11, "Holder", th); ws.write(top + 1, 12, "New products", thr)
    leaders = Counter(r["holder"] for r in records if r["change"] == "New product" and r["dca_no"] >= since)
    for i, (holder, n) in enumerate(sorted(leaders.items(), key=lambda x: (-x[1], x[0]))[:8]):
        ws.merge_range(top + 2 + i, 9, top + 2 + i, 11, holder, F(shrink=True, **line))
        ws.write_formula(top + 2 + i, 12, f'=COUNTIFS(Records[Holder],J{top + 3 + i},Records[Change],"New product",Records[Document],">={since}")', tn, n)

    groups = Counter(r["grp"] for r in records if r["dca_no"] == doc and r["change"] == "New product")
    order = sorted({r["grp"] for r in records}, key=lambda g: (-groups[g], g))
    base = top + 11
    heading(base, 1, 7, f"New products in DCA{doc} by group")
    ws.merge_range(base + 1, 1, base + 1, 6, "Product group", th); ws.write(base + 1, 7, "New products", thr)
    for i, g in enumerate(order):
        ws.merge_range(base + 2 + i, 1, base + 2 + i, 6, g, td)
        ws.write_formula(base + 2 + i, 7, f'=COUNTIFS(Records[Document],LatestDoc,Records[Change],"New product",Records[Product group],B{base + 3 + i})', tn, groups[g])
    bar = wb.add_chart({"type": "bar"})
    bar.add_series({"categories": ["Summary", base + 2, 1, base + 1 + len(order), 1], "values": ["Summary", base + 2, 7, base + 1 + len(order), 7],
                    "fill": {"color": BLUE}, "gap": 60, "data_labels": {"value": True, "font": {**font, "color": INK}}})
    bar.set_legend({"none": True}); bar.set_chartarea({"border": {"none": True}})
    bar.set_y_axis({"reverse": True, "num_font": font, "line": {"color": "#C2C2C2"}, "major_tick_mark": "none"})
    bar.set_x_axis({"visible": False, "major_gridlines": {"visible": False}})
    bar.set_size({"width": 362, "height": 330}); ws.insert_chart(9, 9, bar, {"description": "Bars: new products in the latest document by product group", "object_position": 2})
    ws.merge_range(base + 1, 9, base + 6, 12, f"Covers NPRA approval documents from DCA{stored[0]['dca_no']} onwards, not the full product register. "
                   "Holder names are counted as published. See About for definitions.", F(font_color=MUTED, font_size=9, text_wrap=True, valign="top"))
    ws.print_area(0, 0, base + 2 + len(order), 13)
    S["Summary"].activate()
    wb.close()
    return {"records": len(records), "documents": len(stored), "products": len(current), "new_products": new, "renewals": renewed,
            "holder_changes": in_doc[doc, "Change of holder"], "site_changes": in_doc[doc, "Change of site"], "expiring": len(ahead)}
