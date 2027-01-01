# HealthLink and NPRA Monitor

[![tests](https://github.com/YeohJiaLok/healthlink-npra-monitor/actions/workflows/tests.yml/badge.svg)](https://github.com/YeohJiaLok/healthlink-npra-monitor/actions/workflows/tests.yml)

Two projects in one repository:

| | What it does | Built with |
| --- | --- | --- |
| **Part 1: HealthLink** | Book an online doctor consultation. Separate sign-in for patients, doctors and admins | Angular 22, Node, Fastify, SQLite |
| **Part 2: NPRA Monitor** | Downloads Malaysia's new medicine approvals, reads the PDF tables into a database, and checks for new ones every day | Python, Playwright, SQLite, n8n |

**Go to:** [Screenshots](#screenshots) · [Install HealthLink](#install-part-1-healthlink) · [Install NPRA Monitor](#install-part-2-npra-monitor) · [Database sample](#database-sample) · [Tests](#tests) · [Problems](#if-something-does-not-work)

## Screenshots

### HealthLink

| Find a doctor | Book a consultation |
| --- | --- |
| ![Doctor list with My Consultations beside it](docs/screenshots/home.png) | ![Booking form open](docs/screenshots/drawer.png) |
| **Sign in** | **Medical certificate** |
| ![Patient sign-in page](docs/screenshots/login.png) | ![Sample medical certificate](docs/screenshots/certificate.png) |
| **Doctor issues a certificate** | **Admin** |
| ![Doctor view](docs/screenshots/doctor-issue-mc.png) | ![Admin view](docs/screenshots/admin.png) |

### NPRA Monitor

**Main workflow: n8n runs the Python and Playwright code.** Checks every day at 9am. This run found one new document.

![n8n workflow that runs the Playwright code and found one new document](docs/screenshots/n8n-new-document.png)

**Second workflow: n8n steps only, without Python or Playwright.** Run by hand. This run loaded all 24 documents.

![n8n-only workflow that loaded all 24 documents](docs/screenshots/n8n-only.png)

**Excel report**

![Summary sheet of the Excel report](docs/screenshots/npra-report.png)

## What you need

| | HealthLink | NPRA Monitor | n8n (optional) |
| --- | --- | --- | --- |
| Node.js | 24.15 or newer | | Any version with npm |
| Python | | 3.9 or newer | |
| Free disk space | 1 GB | 1 GB | 3 GB |
| System | macOS or Linux | macOS or Linux | macOS or Linux |

On Windows, use [WSL](https://learn.microsoft.com/windows/wsl/install). No database server, account or API key is needed.

```bash
git clone https://github.com/YeohJiaLok/healthlink-npra-monitor.git
cd healthlink-npra-monitor
```

Run every block below from this folder.

## Install Part 1: HealthLink

```bash
(cd healthlink/api && npm ci)
(cd healthlink/web && npm ci && npm run build)
(cd healthlink/api && npm start)
```

Open **http://localhost:4300**. This one command runs the website, the API and the database. Press Ctrl+C to stop.

| Role | Sign in at | Email | Can do |
| --- | --- | --- | --- |
| Patient | [/login](http://localhost:4300/login) | `john@healthlink.demo` | Book, change and cancel consultations; see records and certificates |
| Doctor | [/login/doctor](http://localhost:4300/login/doctor) | `sarah.lim@healthlink.demo` | See their schedule, complete visits, issue certificates |
| Admin | [/login/admin](http://localhost:4300/login/admin) | `admin@healthlink.demo` | Manage doctors, users and bookings; read the activity log |

The password for every demo account is `HealthLink#2026`. The people and data are made up, and demo accounts are not created in production.

To reset the demo data, stop the app and delete `healthlink/api/data`.

For development with live reload, run `npm run dev` in `healthlink/api` and `npm start` in `healthlink/web`, then open http://localhost:4200. Settings are listed in [healthlink/api/.env.example](healthlink/api/.env.example).

More: [API routes, security and what is not included](docs/healthlink.md).

## Install Part 2: NPRA Monitor

```bash
cd npra-monitor
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/playwright install chromium
.venv/bin/python -m npra backfill
```

On a new Linux machine, use `.venv/bin/playwright install --with-deps chromium`. Playwright 1.60 supports Ubuntu up to 24.04, not 26.04 yet.

`backfill` downloads every document from DCA404 (January 2025) to the latest and saves them in `data/npra.sqlite`. Then, still inside `npra-monitor`:

| Command | What it does |
| --- | --- |
| `.venv/bin/python -m npra monitor` | Gets only new or replaced documents. Safe to run again: it never saves a record twice |
| `.venv/bin/python -m npra check` | Says what is new without downloading. Add `--headed` to watch the browser |
| `.venv/bin/python -m npra report` | Makes the Excel report in `data/reports` |
| `.venv/bin/python -m npra status` | Shows what is saved |
| `.venv/bin/python -m npra export out.csv` | Exports to CSV |

### How it works

```mermaid
flowchart LR
  W[NPRA website] --> A["discover.py<br/>get the PDFs"]
  A --> B["parse.py<br/>read the tables"]
  B -->|every row is valid| C["db.py<br/>save to SQLite"]
  B -->|anything is wrong| E["save nothing,<br/>report why, try again next run"]
  C --> D["report.py<br/>make the Excel report"]
```

Each file has one job, so a change on the NPRA website or in its PDFs is fixed in one place.

| Step | File | What it does |
| --- | --- | --- |
| 1. Get | [discover.py](npra-monitor/npra/discover.py) | Opens the NPRA page with Playwright, finds every document from DCA404, and downloads the new or replaced PDFs |
| 2. Read | [parse.py](npra-monitor/npra/parse.py) | Reads the tables and checks every row: numbering, registration number, dates, no empty fields |
| 3. Save | [db.py](npra-monitor/npra/db.py) | Saves each document completely or not at all, and never twice |
| 4. Report | [report.py](npra-monitor/npra/report.py) | Builds the Excel report from the database, without using the website |

[pipeline.py](npra-monitor/npra/pipeline.py) runs steps 1 to 3 in order. [problems.py](npra-monitor/npra/problems.py) turns an error into what happened and what to do. `backfill` and `monitor` run steps 1 to 3; `report` runs step 4.

### Run it every day with n8n (optional)

After the steps above, from the main folder:

```bash
cd n8n
./start.sh          # the real database
./start.sh demo     # a copy without the latest document, to see one being found
```

Open http://localhost:5678, create a local account, open **NPRA monitor** and press **Execute workflow**. It then checks daily at 9am while n8n is running.

A second workflow, **NPRA monitor (n8n only)**, does the same job without Python.

More: [what happens when something goes wrong, both n8n workflows, and how the data is kept correct](docs/npra-monitor.md).

## Database sample

On 31 December 2026 the database held **12,750 records from 24 documents** (DCA404 to DCA427).

- [First 100 records](npra-monitor/samples/npra_sample_100.csv), readable on GitHub
- [All records](npra-monitor/samples/npra_all_records.csv) (CSV)
- [Excel report](npra-monitor/samples/npra_report.xlsx) with a summary, products expiring soon and data checks

| Document | Registration no. | Product | Change | Registered | Expires |
| --- | --- | --- | --- | --- | --- |
| DCA427 | MAL11125044T | Zheng Ren Shen Chang Cao Plus Gao | Renewal | 2027-01-28 | 2032-01-28 |
| DCA427 | MAL26126027ACZ | DXM-Ondansetron Solution for Injection or Infusion 4mg/2ml | New product | 2026-12-03 | 2031-12-03 |
| DCA427 | MAL19920880XC | PANAU SALAP CHAP PISANG | Change of holder | 2022-06-16 | 2027-06-16 |
| DCA427 | MAL13025017TR | NUTRILITE M-Plus, Tablet | Change of site | 2023-03-02 | 2028-03-02 |

Source: [NPRA, new products approved](https://www.npra.gov.my/index.php/en/informationen/new-products-indication/new-products-approved-quest3.html). The PDFs themselves are not included.

## Tests

These also run on GitHub after every push.

```bash
(cd healthlink/api && npm run typecheck && npm test)
(cd healthlink/web && npm test -- --watch=false)
(cd healthlink/web && npx playwright install chromium && npm run build && npm run e2e)
(cd npra-monitor && .venv/bin/python -m pytest)
```

## If something does not work

| What you see | What to do |
| --- | --- |
| `EADDRINUSE` | The app is already running. Open the address, or stop the other copy first |
| The HealthLink page is empty or not found | Run `npm run build` in `healthlink/web`, then start again |
| Node syntax or `node:sqlite` errors | Check that `node --version` is 24.15 or newer |
| `Executable doesn't exist` | Run `.venv/bin/playwright install chromium` in `npra-monitor` |
| `attempted relative import` | Use `python -m npra monitor`, not the file name |
| n8n says to set up `npra-monitor` first | Finish the Part 2 steps, including `backfill` |

## Folders

| Folder | Contents |
| --- | --- |
| `healthlink/web` | Website |
| `healthlink/api` | API and database |
| `npra-monitor` | Playwright, PDF reading, database, Excel |
| `n8n` | The two workflows and a start script |
| `docs` | More detail and screenshots |

[run.txt](run.txt) has the same commands as plain text, with all demo accounts.
