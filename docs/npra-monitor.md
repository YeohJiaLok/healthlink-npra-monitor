# NPRA monitor: how it works

Installation is in the [README](../README.md).

## Excel report

![Summary sheet](screenshots/npra-report.png)

`samples/npra_report.xlsx` is an example. It has a summary, the latest document, products expiring soon, totals by meeting with links to the source PDFs, all records, and the checks and run history. Totals are live formulas. It covers approvals from DCA404 onwards, not the full NPRA register.

## When something goes wrong

Every failure says what happened and what to do, in the log, in `--json` output and in n8n. It also stays in the run history.

| Problem | What the monitor does |
| --- | --- |
| Website down or slow | Tries 4 times, then reports it. The next run catches up |
| Page layout changed | Stops and reports it, instead of recording "nothing new" |
| NPRA replaces a PDF under the same link | Notices the new date or size on the next check, saves the new version and says how many rows changed. The old PDF is kept |
| NPRA adds words to a label, such as "DCA428 (Pindaan)" | Saves it and asks for a review, instead of skipping it |
| Older documents leave the page | Keeps them in the database and says so |
| The newest stored document leaves the page | Stops and reports it, because the page is probably incomplete |
| A download is not a PDF | Rejects it, keeps the other documents, tries again next run |
| PDF layout changed, or rows missing | Stores nothing from that PDF, keeps the others |
| Stopped halfway | Each document is saved completely or not at all |
| Two runs at once | The second one exits |
| Data looks wrong | 8 checks on every report mark it for review |

## Schedule it with n8n

There is no fixed publishing date, so the workflow checks every day at 9am (Malaysia time) while n8n is running.

![A run that found one new document](screenshots/n8n-new-document.png)

n8n handles the schedule, the decisions and the run history. The Python script does the work with Playwright, so it also runs without n8n. A failed run shows as failed in n8n, with the reason.

Set up `npra-monitor` as above, then (needs npm and about 3 GB of disk; the first start downloads n8n and its own copy of Node 24):

```bash
cd n8n
./start.sh          # the real database
./start.sh demo     # a copy without the latest document, to see one being found
```

Open http://localhost:5678, create a local account (it stays on your computer), open **NPRA monitor** and press **Execute workflow**. To use another n8n, import `n8n/npra-monitor.workflow.json`.

- n8n blocks its Execute Command step by default, because it can run any command. `start.sh` allows it for this local copy, which only accepts connections from this computer. On a shared server, limit who can edit workflows.
- To get alerts, add an Email, Slack or Teams step after the report step. None is connected here.

### A second version, built only from n8n steps

**NPRA monitor (n8n only)** does the whole job without the Python script, its database or a browser. It is a separate workflow with separate data, so the two never affect each other.

![All 24 documents loaded with n8n steps only](screenshots/n8n-only.png)

| | NPRA monitor (main) | NPRA monitor (n8n only) |
|---|---|---|
| Opens the page with | Playwright, a real browser | An HTTP request |
| Reads the PDFs with | Python, with automated tests | A Code step in JavaScript |
| Stores the data in | SQLite | n8n Data tables |
| Excel file | Designed report with 7 sheets | One plain sheet |
| Notices a PDF replaced under the same link | Yes | No |
| Also runs without n8n | Yes | No |
| Schedule | On, daily at 9am | Off until you press **Publish** |

Both give the same 12,750 records from the same 24 documents. The only differences are the wording of the change type and one space in four manufacturer names.

Open it, press **Execute workflow**, then download the Excel file from step 5. The data is under **Data tables**. The main version uses Playwright and is the one to rely on: if NPRA's page ever needs a real browser to load, the n8n-only version stops with an error.

To use it on another n8n, import `n8n/npra-n8n-only.workflow.json` and set `NODE_FUNCTION_ALLOW_EXTERNAL` as in `n8n/start.sh`. This lets the Code step use the PDF library that comes with n8n.

### Schedule it without n8n

Use cron:

```cron
0 9 * * * cd /path/to/npra-monitor && .venv/bin/python -m npra monitor >> data/monitor.log 2>&1
```

## Exit codes

0 fine, 1 a document failed, 2 the site is unreachable or has changed, 3 a problem on this computer. Failed documents are retried on the next run. `monitor --recheck` downloads and compares every document again.

## How the data is kept correct

- Key is document + row, not registration number: 53 cases list one product twice in a document (for example a change of holder, then a renewal). The `current_products` view gives the latest entry per registration number.
- Columns are found by header name, because DCA404 has an extra one.
- Every document must have rows numbered 1 to N with no gaps, valid registration numbers and valid dates, or none of it is stored.
- Dates are normalised to ISO, including one DCA418 row published as raw Excel numbers (`45784`).
- Source oddities are kept: DCA409 row 19 really does have a validity of about 5.2 years.
