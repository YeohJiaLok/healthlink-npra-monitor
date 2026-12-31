import csv
import json
from contextlib import contextmanager

import pytest

from npra import db, discover, pipeline
from npra import __main__ as cli
from npra.discover import DocumentLink, SiteChangedError, select_links
from npra.parse import ParseError, build_records, join_lines, parse_date, status_group

HEADER = ["No.", "No. Pendaftaran MAL", "Nama Produk", "Pemegang", "Pengilang", "Status", "Kategori",
          "Tarikh Daftar", "Tarikh Luput"]


def row(n, mal="MAL10011922TC", status="NEW PRODUCT APPROVED", reg="31-01-2025", exp="31-01-2030"):
    return [str(n), mal, "Product", "Holder", "Maker", status, "VETERINARY -SCHEDULED POISON", reg, exp]


def records(*rows):
    return build_records([(1, HEADER), *[(1, r) for r in rows]])


@pytest.mark.parametrize("raw,iso", [
    ("31-01-2025", "2025-01-31"), ("6/9/2023", "2023-09-06"), ("45784", "2025-05-07"), ("47610", "2030-05-07")])
def test_dates(raw, iso):
    assert parse_date(raw) == iso


@pytest.mark.parametrize("raw", ["", "31-02-2025", "soon", "99999", "2025-01-31"])
def test_bad_dates(raw):
    with pytest.raises(ParseError):
        parse_date(raw)


def test_wrapped_text():
    assert join_lines(["PHARMACEUTIC", "ALS ", "SDN. "]) == "PHARMACEUTICALS SDN."
    assert join_lines(["NON PRESCRIPTION-", "FULL(cid:9)"]) == "NON PRESCRIPTION-FULL"


def test_columns_follow_headers():
    header = ["Bil.", "No. Rujukan", *HEADER[1:]]
    r = row(1)
    [got] = build_records([(1, header), (1, [r[0], "2009052939128", *r[1:]])])
    assert (got.registration_no, got.category) == ("MAL10011922TC", "VETERINARY-SCHEDULED POISON")


def test_repeated_page_headers_are_skipped():
    assert len(build_records([(1, HEADER), (1, row(1)), (2, HEADER), (2, row(2))])) == 2


@pytest.mark.parametrize("rows", [
    [row(1), row(3)], [], [row(1, mal="XYZ")], [row(1, exp="31-01-2020")], [["", *row(1)[1:]]], [row(1)[:5]]])
def test_incomplete_documents_are_rejected(rows):
    with pytest.raises(ParseError):
        records(*rows)


def test_status_groups():
    assert [status_group(s) for s in ("RE-REGISTRATION (RENEWAL)", "RENEWAL (RE-REGISTRATION)", "COH APPROVE",
            "COS - Approved", "PRODUCT APPROVED", "???")] == [
        "RENEWAL", "RENEWAL", "CHANGE_OF_HOLDER", "CHANGE_OF_SITE", "NEW_PRODUCT", "OTHER"]


def test_link_selection():
    a = [{"text": "DCA405  ", "href": "/a b/PBKD405.pdf"}, {"text": "DCA404", "href": "/a/x.pdf"},
         {"text": "DCA403", "href": "/old.pdf"}, {"text": "DCA Members", "href": "/m.html"},
         {"text": "DCA406", "href": "https://evil.example/x.pdf"}]
    assert select_links(a) == [DocumentLink(404, "https://www.npra.gov.my/a/x.pdf"),
                               DocumentLink(405, "https://www.npra.gov.my/a%20b/PBKD405.pdf")]
    with pytest.raises(SiteChangedError):
        select_links([{"text": "Home", "href": "/"}])


def test_same_product_twice_is_kept_and_current_view_is_latest(tmp_path):
    conn = db.connect(tmp_path / "t.sqlite")
    rs = records(row(1, status="COH APPROVE"), row(2, status="RENEWAL (RE-REGISTRATION)"))
    for _ in range(2):
        db.save_document(conn, 404, "u", "f", "h", rs)
    assert conn.execute("SELECT COUNT(*) FROM product_records").fetchone()[0] == 2
    assert [r["status_group"] for r in conn.execute("SELECT * FROM current_products")] == ["RENEWAL"]


def test_failure_keeps_last_good_version(tmp_path):
    conn = db.connect(tmp_path / "t.sqlite")
    db.save_document(conn, 404, "u", "f", "h", records(row(1)))
    db.save_failure(conn, 404, "u2", "boom")
    assert 404 in db.processed_documents(conn)
    assert conn.execute("SELECT COUNT(*) FROM product_records").fetchone()[0] == 1


def test_export_neutralises_formulas(tmp_path):
    conn = db.connect(tmp_path / "t.sqlite")
    r = row(1)
    r[2] = "=HYPERLINK(1)"
    db.save_document(conn, 404, "u", "f", "h", records(r))
    db.export_csv(conn, tmp_path / "o.csv")
    assert next(csv.DictReader((tmp_path / "o.csv").open(encoding="utf-8-sig")))["product_name"][0] == "'"


class InlinePool:
    """Runs submitted work in-process so the stubs below apply."""
    def __init__(self, *_): pass
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def submit(self, fn, *a):
        from concurrent.futures import Future
        f = Future()
        try: f.set_result(fn(*a))
        except Exception as e: f.set_exception(e)
        return f


def test_monitor_only_processes_new_revised_and_failed(tmp_path, monkeypatch):
    site = {404: b"%PDF-a", 405: b"%PDF-bad"}
    dates = {}
    fetched = []

    @contextmanager
    def ctx(_): yield None

    def fake_download(_, link):
        fetched.append(link.dca_no)
        return site[link.dca_no]

    def fake_parse(path):
        if b"bad" in path.read_bytes(): raise ParseError("broken")
        return records(row(1), row(2)) if b"more" in path.read_bytes() else records(row(1))

    monkeypatch.setattr(discover, "browser_context", ctx)
    monkeypatch.setattr(discover, "list_documents", lambda c, s: [DocumentLink(n, f"u{n}") for n in sorted(site)])
    monkeypatch.setattr(discover, "download", fake_download)
    monkeypatch.setattr(discover, "version", lambda _, link: dates.get(link.dca_no, "v1"))
    monkeypatch.setattr(pipeline, "parse_pdf", fake_parse)
    monkeypatch.setattr(pipeline, "ProcessPoolExecutor", InlinePool)

    def run(**kw):
        fetched.clear()
        r = pipeline.sync(tmp_path, delay=0, **kw)
        return list(fetched), r.processed, r.failed

    assert run() == ([404, 405], [404], [405])
    site[405] = b"%PDF-fixed"
    assert run() == ([405], [405], [])          # the failure is retried
    assert run() == ([], [], [])                # nothing new: no downloads
    site[406] = b"%PDF-c"
    assert pipeline.check(tmp_path) == {"listed": 3, "stored": 2, "new": 1, "documents": ["DCA406"],
                                        "replaced": [], "warnings": []}
    assert run() == ([406], [406], [])          # new month appears
    site[404] = b"%PDF-a2"
    assert run(recheck=True) == ([404, 405, 406], [404], [])  # revised in place
    dates[405] = "v2"                           # new date, same content: stored rows stay
    assert run() == ([405], [], []) and run() == ([], [], [])
    dates[405], site[405] = "v3", b"%PDF-more"  # NPRA replaced the file under the same link
    assert pipeline.check(tmp_path)["replaced"] == ["DCA405"]
    r = pipeline.sync(tmp_path, delay=0)
    assert r.processed == [405] and "DCA405: rows added 1, rows removed 0" in r.warnings[0]
    dates[405] = None                           # the server gives no date: not a change
    assert run() == ([], [], [])
    conn = db.connect(tmp_path / "npra.sqlite")
    assert conn.execute("SELECT COUNT(*) FROM product_records").fetchone()[0] == 4

    del site[404]                               # an old document leaves the page: keep it and say so
    assert "No longer on the NPRA page (kept in the database): DCA404" in pipeline.check(tmp_path)["warnings"]
    assert conn.execute("SELECT COUNT(*) FROM product_records WHERE dca_no = 404").fetchone()[0] == 1
    del site[406]                               # the newest one is gone: the page is not complete
    with pytest.raises(SiteChangedError, match="DCA406"):
        pipeline.check(tmp_path)
    assert conn.execute("SELECT note FROM runs ORDER BY id DESC").fetchone()[0].startswith("aborted: DCA406")


def test_reworded_labels_are_never_skipped_silently():
    def link(text, name): return {"text": text, "href": f"/{name}.pdf"}
    only, both = select_links([link("DCA428 (Pindaan)", "a"), link("DCA427", "b"), link("DCA\xa0427 Manual", "c")])[::-1]
    assert only.url.endswith("/a.pdf") and '"DCA428 (Pindaan)"' in only.note
    assert both.url.endswith("/b.pdf") and "compare them" in both.note
    assert select_links([link("DCA4271", "a")])[0].dca_no == 4271


def test_overlapping_runs_are_refused(tmp_path):
    with pipeline.single_instance(tmp_path):
        with pytest.raises(pipeline.AlreadyRunning):
            with pipeline.single_instance(tmp_path):
                pass


@pytest.mark.parametrize("outcome, code, ok", [
    (pipeline.Result(24, [428], [], 500), 0, True),
    (pipeline.Result(24, [], [428], 0), 1, False),
    (discover.SiteChangedError("layout changed"), 2, False),
])
def test_json_output_for_schedulers(monkeypatch, capsys, tmp_path, outcome, code, ok):
    def sync(*_, **__):
        if isinstance(outcome, Exception): raise outcome
        return outcome
    monkeypatch.setattr(pipeline, "sync", sync)
    monkeypatch.setattr("sys.argv", ["npra", "--data", str(tmp_path), "monitor", "--json"])
    assert cli.main() == code
    out = json.loads(capsys.readouterr().out)
    assert out["ok"] is ok and ("error" in out) is not ok
