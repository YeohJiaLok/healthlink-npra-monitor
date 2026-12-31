from datetime import date

import openpyxl
import pytest

from npra import db, discover, parse, report
from npra.problems import explain
from test_npra import records, row


@pytest.fixture
def conn(tmp_path):
    c = db.connect(tmp_path / "npra.sqlite")
    for number, meeting, rows in (
        (426, "2026-11-05", records(row(1), row(2, "MAL10011923TC", reg="05-11-2021", exp="05-11-2026"))),
        (427, "2026-12-03", records(row(1, status="RENEWAL (RE-REGISTRATION)", reg="31-01-2026", exp="31-01-2031"),
                                    row(2, "MAL10011924TC", reg="03-12-2026", exp="01-03-2027")))):
        db.save_document(c, number, f"https://npra/{number}", f"{number}.pdf", "x", rows)
        db.set_meeting_date(c, number, meeting)
    db.save_run(c, 2, 2, 0, 4)
    return c


def test_highlights_and_sheets(conn, tmp_path):
    out = tmp_path / "r.xlsx"
    h = report.build(conn, tmp_path, out, today=date(2026, 12, 30))
    assert (h["document"], h["records"], h["products"], h["new_products"], h["renewals"], h["expiring"]) == ("DCA427", 4, 3, 1, 1, 1)
    wb = openpyxl.load_workbook(out, data_only=True)
    assert wb.sheetnames == ["Summary", "Latest document", "Expiring soon", "Meetings", "All records", "Checks", "About"]
    # Renewed in the later document, so the November entry is no longer the latest one.
    latest = {(r[0], r[3]): r[13] for r in wb["All records"].iter_rows(min_row=5, values_only=True)}
    assert latest[426, "MAL10011922TC"] == "No" and latest[427, "MAL10011922TC"] == "Yes"
    assert [r[2] for r in wb["Expiring soon"].iter_rows(min_row=5, values_only=True)] == ["Within 90 days", "Expired"]
    assert not list(tmp_path.glob("*.part"))


def test_checks_catch_problems(conn, tmp_path):
    db.save_failure(conn, 427, "u", "row numbers are not 1..536")
    conn.execute("DELETE FROM product_records WHERE dca_no = 426 AND row_no = 2")
    conn.execute("UPDATE runs SET finished_at = '2026-12-01T01:00:00Z'")
    h = report.build(conn, tmp_path, tmp_path / "r.xlsx", today=date(2026, 12, 30))
    assert h["to_review"] == ["No document has an unresolved problem", "Every row read from a PDF is stored",
                              "The monitor ran successfully in the last 2 days"]


def test_scraped_text_is_never_a_formula(conn, tmp_path):
    conn.execute("UPDATE product_records SET product_name = '=1+1' WHERE dca_no = 427 AND row_no = 2")
    report.build(conn, tmp_path, tmp_path / "r.xlsx")
    ws = openpyxl.load_workbook(tmp_path / "r.xlsx")["All records"]
    cell = next(c for c in ws["E"] if c.value == "=1+1")
    with __import__("zipfile").ZipFile(tmp_path / "r.xlsx") as z:
        assert b"=1+1" in z.read("xl/sharedStrings.xml") and cell.row


def test_an_open_or_failed_report_keeps_the_old_one(conn, tmp_path, monkeypatch):
    out = tmp_path / "r.xlsx"
    out.write_text("old")
    monkeypatch.setattr(report, "_write", lambda path, *a: path.write_text("half") and 1 / 0)
    with pytest.raises(ZeroDivisionError):
        report.build(conn, tmp_path, out)
    assert out.read_text() == "old" and not list(tmp_path.glob("*.part"))


@pytest.mark.parametrize("text, iso", [
    ("TARIKH MESYUARAT : 16 JANUARI 2025", "2025-01-16"), ("Tarikh  Mesyuarat: 3 Disember 2026", "2026-12-03"),
    ("TARIKH MESYUARAT : 31 FEBRUARI 2025", None), ("no heading", None)])
def test_meeting_date(text, iso):
    assert parse.meeting_date(text) == iso


@pytest.mark.parametrize("exc, problem", [
    (discover.SiteChangedError("x"), "The NPRA page has changed"),
    (discover.DownloadError("HTTP 503"), "The NPRA website did not respond correctly"),
    (parse.ParseError("x"), "A PDF has an unexpected layout"),
    (RuntimeError("BrowserType.launch: Executable doesn't exist at /x"), "The Playwright browser is not installed"),
    (__import__("sqlite3").OperationalError("database is locked"), "The database could not be used"),
    (OSError(28, "No space left on device"), "A file could not be read or written"),
    (KeyError("x"), "Unexpected error")])
def test_errors_say_what_to_do(exc, problem):
    why = explain(exc)
    assert why["problem"] == problem and why["what_to_do"] and why["error"]
