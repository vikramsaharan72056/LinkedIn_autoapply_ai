#!/usr/bin/env python3
"""
ingest_gmail_browser.py — Connects to Chrome CDP, opens Gmail, searches for LinkedIn alerts,
and extracts job links directly from Gmail's DOM.
"""

import os
import sys
import re
import sqlite3
import datetime
from pathlib import Path
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

sys.path.append(str(Path(__file__).parent))
import ingest_alerts

DB_PATH = Path(__file__).parent / "jobs.db"

def extract_jobs_patched(html: str) -> list[dict]:
    """Pull (job_id, title, company, url, snippet) out of Gmail email DOM body, handling Google link redirects."""
    import urllib.parse
    soup = BeautifulSoup(html, "html.parser")
    seen, jobs = set(), []
    for a in soup.find_all("a", href=True):
        href_decoded = urllib.parse.unquote(a["href"])
        m = ingest_alerts.JOB_URL_RE.search(href_decoded)
        if not m:
            continue
        job_id = m.group(1)
        if job_id in seen:
            continue
        title = a.get_text(strip=True)
        if not title or len(title) < 3:
            continue
        seen.add(job_id)
        company = ""
        snippet = ""
        parent = a.find_parent(["td", "div", "tr"])
        if parent:
            txt = parent.get_text(" ", strip=True)
            company = txt.replace(title, "", 1).strip().split("·")[0].strip()[:80]
            snippet = txt.strip()[:1000]
        jobs.append({
            "job_id": job_id,
            "title": title,
            "company": company,
            "url": f"https://www.linkedin.com/jobs/view/{job_id}/",
            "snippet": snippet,
        })
    return jobs

def ingest_via_browser():
    print("Connecting to Chrome on port 9222...")
    with sync_playwright() as p:
        try:
            browser = p.chromium.connect_over_cdp("http://localhost:9222")
        except Exception as e:
            sys.exit(
                f"Error: Connection to Chrome on port 9222 failed.\n"
                f"Make sure Chrome is running with: --remote-debugging-port=9222"
            )
            
        context = browser.contexts[0]
        
        # Look for Gmail tab
        page = None
        for p_tab in context.pages:
            if "mail.google.com" in p_tab.url.lower():
                page = p_tab
                print(f"Found active Gmail tab: {p_tab.url}")
                break
                
        if not page:
            print("Opening new tab for Gmail...")
            page = context.new_page()
            page.goto("https://mail.google.com", wait_until="domcontentloaded")
            
        page.bring_to_front()
        page.wait_for_timeout(2000)
        
        print(f"Current Page Title: '{page.title()}'")
        
        # Check if email rows are already visible
        print("Checking if email rows are visible on the screen...")
        rows_count = 0
        try:
            # Look for them immediately with a generous timeout of 10s (using state='attached')
            page.wait_for_selector('tr.zA', state='attached', timeout=10000)
            rows_count = page.locator('tr.zA').count()
        except Exception as e:
            print(f"Selector check timed out: {e}")
            pass
            
        if rows_count > 0:
            print(f"Detected {rows_count} email thread(s) already visible on screen. Skipping search query input.")
        else:
            # Wait for search box to load and perform search
            print("No email threads visible. Performing Gmail search...")
            try:
                page.wait_for_selector('input[aria-label="Search mail"]', timeout=15000)
                search_input = page.locator('input[aria-label="Search mail"]').first
                search_input.fill('from:linkedin.com "job alert"')
                search_input.press("Enter")
                page.wait_for_timeout(4000)
                page.wait_for_selector('tr.zA', state='attached', timeout=20000)
            except Exception as e:
                print(f"Current page URL: {page.url}")
                sys.exit(f"Error: Failed to perform search or load email list rows: {e}")
            
        rows = page.locator('tr.zA').all()
        # Filter rows to only keep actual email rows containing 'LinkedIn Job Alerts' or relevant text and are visible
        relevant_rows = []
        for row in rows:
            try:
                if row.is_visible():
                    text = row.text_content().lower()
                    if "linkedin" in text and "job" in text:
                        relevant_rows.append(row)
            except:
                pass
                
        if not relevant_rows:
            relevant_rows = rows # Fallback to all rows if filtering gets nothing
            
        print(f"Success! Found {len(relevant_rows)} relevant LinkedIn job alert threads to process.")
        
        con = sqlite3.connect(DB_PATH)
        ingest_alerts.init_db(str(DB_PATH))
        
        total_found = 0
        total_inserted = 0
        
        # Process the first 5 email threads
        for i in range(min(5, relevant_rows_count := len(relevant_rows))):
            try:
                # Re-locate rows because DOM shifts when navigating back
                current_rows = []
                all_trs = page.locator('tr.zA').all()
                for tr in all_trs:
                    try:
                        if tr.is_visible():
                            text = tr.text_content().lower()
                            if "linkedin" in text and "job" in text:
                                current_rows.append(tr)
                    except:
                        pass
                if not current_rows:
                    current_rows = all_trs
                    
                if i >= len(current_rows):
                    break
                row = current_rows[i]
                
                # Get subject
                subject_el = row.locator('span.bog').first
                subject = subject_el.text_content().strip() if subject_el.count() > 0 else f"Thread #{i+1}"
                print(f"\n[{i+1}/5] Opening email: '{subject}'...")
                
                # Click the subject text element to open the email
                subject_el = row.locator('span.bog').first
                if subject_el.count() > 0:
                    subject_el.click(force=True)
                else:
                    row.click(force=True)
                
                # Wait for email body content container (.a3s.aiL)
                page.wait_for_selector('.a3s.aiL', state='attached', timeout=15000)
                page.wait_for_timeout(2000)
                
                # Extract HTML content of the email body
                bodies = page.locator('.a3s.aiL').all()
                for body in bodies:
                    html = body.inner_html()
                    jobs = extract_jobs_patched(html)
                    for job in jobs:
                        total_found += 1
                        try:
                            con.execute(
                                "INSERT INTO jobs (job_id,title,company,url,found_at,snippet) "
                                "VALUES (?,?,?,?,?,?)",
                                (job["job_id"], job["title"], job["company"], job["url"],
                                 datetime.datetime.now().isoformat(timespec="seconds"),
                                 job["snippet"]),
                            )
                            total_inserted += 1
                            print(f"  -> Added: {job['title']} at {job['company']}")
                        except sqlite3.IntegrityError:
                            pass # Deduped
                            
                # Go back to search results
                back_btn = page.locator('div[title="Back to list"], div[aria-label="Back"]').first
                if back_btn.is_visible():
                    back_btn.click(force=True)
                    page.wait_for_selector('tr.zA', state='attached', timeout=12000)
                else:
                    page.go_back()
                    page.wait_for_selector('tr.zA', state='attached', timeout=12000)
                    
                page.wait_for_timeout(1500)
                    
            except Exception as e:
                print(f"Error reading email thread {i+1}: {e}")
                # Try to navigate back to search URL
                try:
                    page.goto("https://mail.google.com/mail/u/0/#search/from%3Alinkedin.com+%22job+alert%22")
                    page.wait_for_selector('tr.zA', state='attached', timeout=20000)
                except:
                    pass
                    
        con.commit()
        con.close()
        print(f"\nIngestion Finished: {total_found} jobs parsed, {total_inserted} new listings added to SQLite.")

if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except:
        pass
    ingest_via_browser()
