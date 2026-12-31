"""Playwright side: find the monthly PDFs on the NPRA page and download them."""
from __future__ import annotations

import logging
import re
import time
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Iterator
from urllib.parse import quote, unquote, urljoin, urlsplit

from playwright.sync_api import BrowserContext, sync_playwright

log = logging.getLogger("npra")

TARGET_URL = (
    "https://www.npra.gov.my/index.php/en/informationen/"
    "new-products-indication/new-products-approved-quest3.html"
)
ALLOWED_HOSTS = {"npra.gov.my", "www.npra.gov.my"}
FIRST_DCA = 404  # January 2025
MAX_PDF_BYTES = 50 * 1024 * 1024


class SiteChangedError(RuntimeError):
    """The page loaded but no longer looks the way we expect."""


class DownloadError(RuntimeError):
    pass


@dataclass(frozen=True)
class DocumentLink:
    dca_no: int
    url: str
    note: str = ""  # something a person should look at


def select_links(anchors: list[dict], since: int = FIRST_DCA) -> list[DocumentLink]:
    """Turn raw <a> data into in-scope links, oldest first.

    The visible label ("DCA404") is the identifier: file names on the site are
    inconsistent (PBKD404 / PBKD-427 / PBKD3866-Julai). NPRA sometimes adds words
    to a label ("DCA318 (Manual)"). Such a link is used when it is the only one for
    its number, and reported either way, so a correction is never skipped silently.
    """
    found: dict[int, DocumentLink] = {}
    reworded: dict[int, DocumentLink] = {}
    seen_any = False
    for a in anchors:
        text = re.sub(r"\s+", " ", a.get("text") or "").strip()
        label = re.match(r"DCA\s*-?\s*(\d{3,4})(?!\d)", text, re.I)
        url = urljoin(TARGET_URL, (a.get("href") or "").strip())
        parts = urlsplit(url)
        if not label or not unquote(parts.path).lower().endswith(".pdf"):
            continue
        if parts.scheme != "https" or parts.hostname not in ALLOWED_HOSTS:
            continue
        seen_any = True
        number = int(label.group(1))
        if number < since:
            continue
        clean = parts._replace(path=quote(unquote(parts.path))).geturl()
        if label.end() < len(text):
            reworded[number] = DocumentLink(number, clean, f'DCA{number} is labelled "{text[:60]}" on the NPRA page')
            continue
        if number in found and found[number].url != clean:
            raise SiteChangedError(f"DCA{number} is linked to two different PDFs")
        found[number] = DocumentLink(number, clean)
    if not seen_any:
        raise SiteChangedError("No DCA PDF links found: the page layout may have changed")
    for number, link in reworded.items():
        exact = found.get(number)
        found[number] = link if exact is None else DocumentLink(
            number, exact.url, f"{link.note}, next to the usual link. The usual one is stored; compare them")
    return [found[n] for n in sorted(found)]


@contextmanager
def browser_context(headless: bool = True) -> Iterator[BrowserContext]:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless)
        try:
            yield browser.new_context(locale="en-MY")
        finally:
            browser.close()


def _retry(action, what: str, attempts: int = 4):
    for attempt in range(1, attempts + 1):
        try:
            return action()
        except SiteChangedError:
            raise
        except Exception as exc:  # network errors surface as several Playwright types
            if attempt == attempts:
                raise DownloadError(f"{what} failed after {attempts} attempts: {exc}") from exc
            time.sleep(2 ** attempt)


def list_documents(context: BrowserContext, since: int = FIRST_DCA) -> list[DocumentLink]:
    def load():
        page = context.new_page()
        try:
            response = page.goto(TARGET_URL, wait_until="domcontentloaded", timeout=60_000)
            if response is None or not response.ok:
                raise DownloadError(f"HTTP {response.status if response else 'no response'}")
            # Months sit in collapsed accordions, so read the DOM, not visible text.
            return page.locator("a[href]").evaluate_all(
                "els => els.map(e => ({text: e.textContent, href: e.getAttribute('href')}))"
            )
        finally:
            page.close()

    return select_links(_retry(load, "Loading the NPRA page"), since)


def version(context: BrowserContext, link: DocumentLink) -> str | None:
    """The server's date and size for a PDF, to notice a replaced file without downloading it."""
    try:
        response = context.request.head(link.url, timeout=30_000)
        headers = response.headers
        if response.ok and headers.get("last-modified") and headers.get("content-length"):
            return f"{headers['last-modified']} | {headers['content-length']}"
    except Exception as exc:  # only a hint: the page itself was already read
        log.warning("DCA%d: could not check for a replaced file (%s)", link.dca_no, str(exc).splitlines()[0])
    return None


def download(context: BrowserContext, link: DocumentLink) -> bytes:
    def fetch() -> bytes:
        response = context.request.get(link.url, timeout=90_000)
        if not response.ok:
            raise DownloadError(f"HTTP {response.status}")
        if urlsplit(response.url).hostname not in ALLOWED_HOSTS:
            raise DownloadError(f"redirected off-site to {response.url}")
        body = response.body()
        # The CMS can answer 200 with an HTML error page; trust the bytes only.
        if not body.startswith(b"%PDF-"):
            raise DownloadError("response is not a PDF")
        if len(body) > MAX_PDF_BYTES:
            raise DownloadError("PDF is unexpectedly large")
        return body

    return _retry(fetch, f"Downloading DCA{link.dca_no}")
