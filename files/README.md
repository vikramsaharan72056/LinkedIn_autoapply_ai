# Local Attended Job Assistant — Safe Core

This is the fully ToS-compliant, risk-free job helper pipeline. It uses an **attended design** to interact with LinkedIn:
1. **Unattended operations** (email alert fetching and lightweight AI filter pre-ranking) carry 0% account risk.
2. **Interactive operations** (pulling full JDs and pre-filling Easy Apply modals) connect directly to your open Google Chrome session via a remote debugging port (`localhost:9222`). This means LinkedIn sees you driving the browser yourself, eliminating any bot fingerprints or headless session-cookie risks.

---

## What's Here

| File | What it does | Risk Level |
|------|--------------|------------|
| `answer_bank.yaml` | Your profile facts, skills, notice period, canned answers, and filters. Edit this once. | 0% (local file) |
| `pipeline.py` | Runs `ingest_alerts.py` to pull job links from emails, then runs a lightweight Claude filter checking only titles, companies, and email snippets. | 0% (No LinkedIn site visits) |
| `scrape_attended.py` | Connects to your open Chrome window, grabs the full JD text of the active job tab, and runs deep Claude ranking and document tailoring. | Safe (uses your active browser) |
| `apply_assist.py` | Connects to your open Chrome window, clicks "Easy Apply", fills forms step-by-step from your bank + Claude answers, and stops before final submission. | Safe (stops for human submit) |
| `dashboard.py` | FastAPI backend exposing a local web control center to view lists, fetch JDs, edit cover letters, and trigger application assist. | 0% (local server) |

---

## Setup & Prerequisites

### 1. Install Python Dependencies

Install the required modules for parsing, API calling, Playwright, and running the FastAPI web server:
```bash
pip install fastapi uvicorn jinja2 beautifulsoup4 anthropic pyyaml pypdf playwright python-dotenv
playwright install
```

### 2. Configure Environment Variables

Create or reuse a `.env` file in the parent folder, or ensure the following variables are defined in your backend `.env` (the scripts will load them automatically):
- `ANTHROPIC_API_KEY`: Your Anthropic Sonnet key.
- `IMAP_HOST`: e.g. `imap.gmail.com`
- `IMAP_USER`: Your Gmail email address.
- `IMAP_PASS`: Your Gmail **App Password** (Google Account > Security > App Passwords).

### 3. Launch Chrome with Remote Debugging Enabled

For Playwright to connect to your browser, you must start Google Chrome with remote debugging on port `9222`.

In **Windows PowerShell**, close all Chrome windows and run:
```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:USERPROFILE\chrome-debug-profile"
```
*Note: Make sure to log in to LinkedIn on this browser window once.*

---

## Running the App

### 1. Run Ingestion & Pre-ranking Pipeline
Fetches job alerts from the last 3 days and pre-ranks them based on snippet details:
```bash
python files/pipeline.py --days 3
```
Jobs that match your basic stack/remote filter are marked as `pending_jd` and queued on the dashboard.

### 2. Start the Review Dashboard
```bash
python files/dashboard.py
```
Open **[http://localhost:8000](http://localhost:8000)** in your browser.

---

## Attended Workflow inside Dashboard

1. **Review Pending List**: Open the dashboard to see jobs under `pending_jd`.
2. **Attended Scrape**: With your LinkedIn tab open in the debugger Chrome window, click **Fetch JD (Attended)**. Playwright will connect, grab the full description text, and update the dashboard with a deep Claude evaluation (scores, matches, gaps, and tailored cover letter/answers).
3. **Pasting Fallback**: Alternatively, click **Paste JD** to paste description text manually and rank instantly.
4. **Attended Apply**: Click **⚡ Assist Apply** on any ranked job. Playwright will connect to the active LinkedIn page, pre-fill form fields and questions, and halt. Review the fields and click **Submit** manually.
