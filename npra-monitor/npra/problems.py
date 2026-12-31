"""Turn an exception into what happened and what to do, for people who read alerts."""
from __future__ import annotations

import sqlite3

from .discover import DownloadError, SiteChangedError
from .parse import ParseError


def explain(exc: BaseException) -> dict[str, str]:
    text = str(exc)
    if isinstance(exc, SiteChangedError):
        title = "The NPRA page has changed"
        action = "Open the NPRA page and compare its document links with select_links in discover.py."
    elif isinstance(exc, DownloadError):
        title = "The NPRA website did not respond correctly"
        action = "Usually temporary: the next run tries again. If it continues, open the page in a browser."
    elif isinstance(exc, ParseError):
        title = "A PDF has an unexpected layout"
        action = "Nothing from that PDF was stored. Compare it with an earlier one, then update parse.py."
    elif "Executable doesn't exist" in text:
        title = "The Playwright browser is not installed"
        action = "Run: .venv/bin/playwright install chromium"
    elif isinstance(exc, sqlite3.Error):
        title = "The database could not be used"
        action = "Check free disk space, and that no other program has the database open."
    elif isinstance(exc, OSError):
        title = "A file could not be read or written"
        action = "Check free disk space and folder permissions."
    else:
        title = "Unexpected error"
        action = "Run the same command in a terminal to see the full log."
    first_line = (text.strip().splitlines() or [type(exc).__name__])[0]
    return {"problem": title, "error": first_line[:300], "what_to_do": action}
