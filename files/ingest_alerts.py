#!/usr/bin/env python3
"""
ingest_alerts.py — pull jobs from LinkedIn job-alert EMAILS, not the site.

LinkedIn emails you the alerts; this reads your inbox over IMAP and extracts the
postings. That's consuming data LinkedIn pushes to you — your script never makes
an automated request to linkedin.com, so there's no automated-access question at
all. Results land in a local SQLite DB, deduped by job id.

Setup:
  1. In LinkedIn, set your saved searches to email you (Daily or Weekly).
  2. For Gmail, create an App Password (Google Account > Security > App passwords)
     — do NOT use your main password.
  3. export IMAP_HOST=imap.gmail.com IMAP_USER=you@gmail.com IMAP_PASS=app_password

Usage:
    python ingest_alerts.py --days 3
    python ingest_alerts.py --days 7 --db jobs.db

Deps:
    pip install beautifulsoup4
"""

import argparse
import email
import imaplib
import os
import re
import sqlite3
import sys
from datetime import datetime, timedelta
from email.header import decode_header

from bs4 import BeautifulSoup

ALERT_SENDERS = ["jobalerts-noreply@linkedin.com", "jobs-listings@linkedin.com",
                 "jobs-noreply@linkedin.com"]
JOB_URL_RE = re.compile(r"https://www\.linkedin\.com/(?:comm/)?jobs/view/(\d+)")


def init_db(path: str) -> sqlite3.Connection:
    con = sqlite3.connect(path)
    con.execute("""
        CREATE TABLE IF NOT EXISTS jobs (
            job_id                   TEXT PRIMARY KEY,
            title                    TEXT,
            company                  TEXT,
            url                      TEXT,
            source                   TEXT DEFAULT 'linkedin_email',
            status                   TEXT DEFAULT 'new', -- new | pending_jd | ranked | skipped | applied
            found_at                 TEXT,
            snippet                  TEXT,               -- brief summary from email
            jd_text                  TEXT,               -- full job description
            location                 TEXT,
            salary_raw               TEXT,
            is_remote                INTEGER,
            fit_score                INTEGER,
            verdict                  TEXT,
            matched_requirements     TEXT,               -- JSON array
            gaps                     TEXT,               -- JSON array
            flags                    TEXT,               -- JSON array
            seniority_band           TEXT,
            salary_signal            TEXT,
            one_line_reason          TEXT,
            recommended_resume       TEXT,
            recommended_resume_path  TEXT,
            cover_letter             TEXT,
            screening_qa             TEXT,               -- JSON array of Q&As
            ranked_at                TEXT
        )
    """)
    con.commit()
    return con


def decode(s) -> str:
    if not s:
        return ""
    parts = decode_header(s)
    out = ""
    for text, enc in parts:
        out += text.decode(enc or "utf-8", "ignore") if isinstance(text, bytes) else text
    return out


def extract_jobs(html: str) -> list[dict]:
    """Pull (job_id, title, company, url, snippet) tuples out of one alert email."""
    soup = BeautifulSoup(html, "html.parser")
    seen, jobs = set(), []
    for a in soup.find_all("a", href=True):
        m = JOB_URL_RE.search(a["href"])
        if not m:
            continue
        job_id = m.group(1)
        if job_id in seen:
            continue
        title = a.get_text(strip=True)
        if not title or len(title) < 3:
            continue
        seen.add(job_id)
        # company usually sits in the next sibling/parent text block
        company = ""
        snippet = ""
        parent = a.find_parent(["td", "div", "tr"])
        if parent:
            txt = parent.get_text(" ", strip=True)
            company = txt.replace(title, "", 1).strip().split("·")[0].strip()[:80]
            snippet = txt.strip()[:1000] # Grab text context around the job link
        jobs.append({
            "job_id": job_id,
            "title": title,
            "company": company,
            "url": f"https://www.linkedin.com/jobs/view/{job_id}/",
            "snippet": snippet,
        })
    return jobs


def body_html(msg) -> str:
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_type() == "text/html":
                payload = part.get_payload(decode=True)
                if payload:
                    return payload.decode(part.get_content_charset() or "utf-8", "ignore")
        return ""
    payload = msg.get_payload(decode=True)
    return payload.decode(msg.get_content_charset() or "utf-8", "ignore") if payload else ""


def ingest(days: int, db_path: str) -> tuple[int, int]:
    host = os.environ.get("IMAP_HOST", "imap.gmail.com")
    user, pw = os.environ.get("IMAP_USER"), os.environ.get("IMAP_PASS")
    if not user or not pw:
        sys.exit("Set IMAP_USER and IMAP_PASS (use an App Password for Gmail).")

    con = init_db(db_path)
    M = imaplib.IMAP4_SSL(host)
    M.login(user, pw)
    M.select("INBOX")

    since = (datetime.now() - timedelta(days=days)).strftime("%d-%b-%Y")
    found, inserted = 0, 0
    for sender in ALERT_SENDERS:
        typ, data = M.search(None, f'(SINCE {since} FROM "{sender}")')
        if typ != "OK":
            continue
        for num in data[0].split():
            _, raw = M.fetch(num, "(RFC822)")
            msg = email.message_from_bytes(raw[0][1])
            for job in extract_jobs(body_html(msg)):
                found += 1
                try:
                    con.execute(
                        "INSERT INTO jobs (job_id,title,company,url,found_at,snippet) "
                        "VALUES (?,?,?,?,?,?)",
                        (job["job_id"], job["title"], job["company"], job["url"],
                         datetime.now().isoformat(timespec="seconds"), job["snippet"]),
                    )
                    inserted += 1
                except sqlite3.IntegrityError:
                    pass   # already have it — dedupe by primary key
    con.commit()
    M.logout()
    con.close()
    return found, inserted


def main():
    ap = argparse.ArgumentParser(description="Ingest LinkedIn job-alert emails into SQLite.")
    ap.add_argument("--days", type=int, default=3, help="How many days back to scan")
    ap.add_argument("--db", default="jobs.db", help="SQLite database path")
    args = ap.parse_args()

    found, inserted = ingest(args.days, args.db)
    print(f"Scanned alerts from the last {args.days} day(s): "
          f"{found} job links seen, {inserted} new added to {args.db}.")
    print("Next: rank the new ones, e.g.")
    print("  sqlite3 jobs.db \"select job_id,title,company from jobs where status='new'\"")


if __name__ == "__main__":
    main()
