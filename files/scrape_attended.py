#!/usr/bin/env python3
"""
scrape_attended.py — Connects to user's browser via CDP on port 9222,
scrapes LinkedIn JD, and runs deep Claude ranking + tailoring (cover letter, Q&As).
"""

import os
import sys
import json
import sqlite3
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright
from openai import OpenAI
import yaml

sys.path.append(str(Path(__file__).parent))
import rank_job
from checkpoint import guard_against_checkpoint, CheckpointPaused
from ranking_rubric import RANKING_SYSTEM, build_ranking_prompt, strip_fences

ANSWER_BANK = Path(__file__).parent / "answer_bank.yaml"
DB_PATH = Path(__file__).parent / "jobs.db"
MODEL = "gpt-4o"

def load_answer_bank(path=ANSWER_BANK) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)

def run_deep_ranking(client: OpenAI, bank: dict, resume_text: str, jd_text: str, title: str, company: str, posting_meta: dict | None = None) -> dict:
    """Invokes OpenAI to evaluate fit, matches/gaps, write a cover letter, and pre-generate screening answers."""
    exp = bank.get("experience_years", {})
    prefs = bank.get("preferences", {})
    canned = bank.get("canned_answers", {})
    
    candidate_profile = {
        "identity": bank.get("identity", {}),
        "preferences": prefs,
        "experience_years": exp,
        "canned_answers": canned
    }
    
    prompt = build_ranking_prompt(
        candidate_facts=candidate_profile,
        resume_text=resume_text,
        jd_text=jd_text,
        posting_meta=posting_meta
    )

    response = client.chat.completions.create(
        model=MODEL,
        messages=[
            {"role": "system", "content": RANKING_SYSTEM},
            {"role": "user", "content": prompt}
        ],
        max_tokens=2048,
        response_format={"type": "json_object"}
    )
    raw = response.choices[0].message.content.strip()
    raw = strip_fences(raw)
    return json.loads(raw)


def scrape_job_via_cdp(job_url: str) -> dict:
    """Connects to port 9222 and scrapes the job details. Scans tabs first."""
    print(f"Connecting to Chrome on port 9222...")
    with sync_playwright() as p:
        try:
            browser = p.chromium.connect_over_cdp("http://localhost:9222")
        except Exception as e:
            raise RuntimeError(
                f"Failed to connect to Chrome remote debugging port 9222.\n"
                f"Error: {e}\n"
                f"Please ensure Chrome is running with:\n"
                f"  chrome.exe --remote-debugging-port=9222 --user-data-dir=\"C:\\temp\\chrome-profile\""
            )
        
        # Grab default context or first context
        context = browser.contexts[0] if browser.contexts else browser.new_context()
        
        # 1. Scan open tabs for the job URL or ID
        job_id = None
        import re
        m = re.search(r"jobs/view/(\d+)", job_url)
        if m:
            job_id = m.group(1)
            
        page = None
        for p_tab in context.pages:
            url_low = p_tab.url.lower()
            if job_url.lower() in url_low or (job_id and job_id in url_low):
                print(f"Found active tab matching the job URL: {p_tab.url}")
                page = p_tab
                break
                
        if not page:
            print(f"No active tab found. Opening a new tab for: {job_url}")
            page = context.new_page()
            page.goto(job_url, wait_until="domcontentloaded", timeout=45000)
            
        page.bring_to_front()
        
        # Check for CAPTCHA/Checkpoint/Sign-In Wall using centralized non-polling guard
        try:
            if not guard_against_checkpoint(page):
                raise RuntimeError("Checkpoint still active after confirmation check. Aborting scrape.")
        except CheckpointPaused as e:
            raise RuntimeError(f"CDP Scraper paused due to security challenge: {e}")
        
        # Try to expand description if present (both LinkedIn standard layouts)
        try:
            page.click('button[aria-label="Show more,visually expands previously read content"]', timeout=3000)
        except:
            pass
        try:
            page.click('.show-more-less-html__button', timeout=2000)
        except:
            pass
            
        page.wait_for_timeout(1000)
        
        # Extract fields
        title = ""
        for sel in ['h1.t-24', 'h1.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', 'h1']:
            try:
                el = page.locator(sel).first
                if el.is_visible():
                    title = el.text_content().strip()
                    break
            except:
                pass
                
        company = ""
        for sel in ['.jobs-unified-top-card__company-name a', '.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name']:
            try:
                el = page.locator(sel).first
                if el.is_visible():
                    company = el.text_content().strip()
                    break
            except:
                pass
                
        location = ""
        for sel in ['.jobs-unified-top-card__bullet', '.job-details-jobs-unified-top-card__primary-description-container']:
            try:
                el = page.locator(sel).first
                if el.is_visible():
                    location = el.text_content().strip()
                    break
            except:
                pass
                
        salary_raw = ""
        for sel in ['.jobs-unified-top-card__job-insight--highlight', '.compensation__salary']:
            try:
                el = page.locator(sel).first
                if el.is_visible():
                    salary_raw = el.text_content().strip()
                    break
            except:
                pass
                
        jd_text = ""
        for sel in ['.jobs-description__content', '.jobs-description-content', '#job-details']:
            try:
                el = page.locator(sel).first
                if el.is_visible():
                    jd_text = el.text_content().strip()
                    break
            except:
                pass
                
        if not jd_text:
            # Fallback to general page text if containers don't match
            print("Warning: Specific JD container not found. Fetching body text.")
            jd_text = page.locator("body").text_content()
            
        # Extract applicant count and post age if possible
        applicant_count = None
        posted_age_days = None
        try:
            import re
            # Look at all subtitle and description texts on the page that could contain applicant counts/dates
            selectors = [
                '.jobs-unified-top-card__subtitle-item',
                '.job-details-jobs-unified-top-card__primary-description-container',
                '.jobs-unified-top-card__primary-description-container',
                '.tvm__text',
                '.jobs-unified-top-card__applicant-count',
                '.jobs-premium-personal-jobs-insight__job-applicants-count',
                '.job-details-jobs-unified-top-card__job-insight'
            ]
            texts = []
            for sel in selectors:
                try:
                    loc = page.locator(sel)
                    for i in range(loc.count()):
                        txt = loc.nth(i).text_content()
                        if txt:
                            texts.append(txt.strip())
                except:
                    pass
            
            for text in texts:
                text_clean = re.sub(r'\s+', ' ', text)
                if applicant_count is None:
                    m_app = re.search(r"(\d[\d,\s]*)\s+applicant", text_clean, re.IGNORECASE)
                    if m_app:
                        digits = re.sub(r"\D", "", m_app.group(1))
                        if digits:
                            applicant_count = int(digits)
                            print(f"Scraped applicant count: {applicant_count}")
                if posted_age_days is None:
                    m_age = re.search(r"(\d+)\s+(hour|day|week|month)s?\s+ago", text_clean, re.IGNORECASE)
                    if m_age:
                        val = int(m_age.group(1))
                        unit = m_age.group(2).lower()
                        if "hour" in unit:
                            posted_age_days = 0
                        elif "day" in unit:
                            posted_age_days = val
                        elif "week" in unit:
                            posted_age_days = val * 7
                        elif "month" in unit:
                            posted_age_days = val * 30
                        print(f"Scraped post age (days): {posted_age_days}")
        except Exception as e:
            print(f"Warning: Failed to scrape post metadata: {e}")
            
        return {
            "title": title or "Unknown Title",
            "company": company or "Unknown Company",
            "location": location,
            "salary_raw": salary_raw,
            "jd_text": jd_text.strip(),
            "applicant_count": applicant_count,
            "posted_age_days": posted_age_days
        }

def run_scrape_and_rank(job_id: str) -> dict:
    """Scrapes the JD from Chrome CDP, runs full ranking/tailoring, and saves to DB."""
    con = sqlite3.connect(DB_PATH)
    cursor = con.cursor()
    cursor.execute("SELECT url, title, company FROM jobs WHERE job_id = ?", (job_id,))
    row = cursor.fetchone()
    if not row:
        con.close()
        raise ValueError(f"Job ID {job_id} not found in database.")
        
    url, db_title, db_company = row
    
    # 1. Scrape via Playwright CDP
    scraped = scrape_job_via_cdp(url)
    
    title = scraped["title"] if scraped["title"] != "Unknown Title" else db_title
    company = scraped["company"] if scraped["company"] != "Unknown Company" else db_company
    jd_text = scraped["jd_text"]
    location = scraped["location"]
    salary_raw = scraped["salary_raw"]
    applicant_count = scraped.get("applicant_count")
    posted_age_days = scraped.get("posted_age_days")
    is_remote = 1 if ("remote" in (location + " " + jd_text).lower() or "wfh" in (location + " " + jd_text).lower()) else 0
    
    # 2. Run deep ranking via OpenAI
    api_key = os.environ.get("OPENAI_API_KEY")
    client = OpenAI(api_key=api_key)
    bank = load_answer_bank()
    
    # Choose resume variant
    variant, resume_path = rank_job.pick_resume(bank, jd_text)
    resume_text = rank_job.read_text(resume_path)
    
    # Construct posting_meta
    posting_meta = {}
    if applicant_count is not None:
        posting_meta["applicant_count"] = applicant_count
    if posted_age_days is not None:
        posting_meta["posted_age_days"] = posted_age_days
        
    print(f"Submitting JD to Claude using resume variant: {variant} with posting_meta: {posting_meta}...")
    eval_res = run_deep_ranking(client, bank, resume_text, jd_text, title, company, posting_meta=posting_meta)
    
    # Save back to SQLite
    from datetime import datetime
    cursor.execute("""
        UPDATE jobs SET
            title = ?,
            company = ?,
            jd_text = ?,
            location = ?,
            salary_raw = ?,
            is_remote = ?,
            fit_score = ?,
            verdict = ?,
            matched_requirements = ?,
            gaps = ?,
            flags = ?,
            seniority_band = ?,
            salary_signal = ?,
            one_line_reason = ?,
            recommended_resume = ?,
            recommended_resume_path = ?,
            cover_letter = ?,
            screening_qa = ?,
            status = 'ranked',
            ranked_at = ?
        WHERE job_id = ?
    """, (
        title,
        company,
        jd_text,
        location,
        salary_raw,
        is_remote,
        eval_res.get("fit_score"),
        eval_res.get("verdict"),
        json.dumps([req["text"] for req in eval_res.get("requirements", []) if req["status"] == "met"]),
        json.dumps([f"{req['text']} ({req['status']}: {req['evidence']})" for req in eval_res.get("requirements", []) if req["status"] != "met"]),
        json.dumps([f"{f['flag']}: {f['evidence']}" for f in eval_res.get("posting_flags", [])]),
        eval_res.get("seniority_band"),
        eval_res.get("salary_signal"),
        eval_res.get("one_line_reason"),
        variant,
        resume_path,
        eval_res.get("cover_letter"),
        json.dumps(eval_res.get("screening_qa", [])),
        datetime.now().isoformat(timespec="seconds"),
        job_id
    ))
    
    con.commit()
    con.close()
    
    print(f"🎉 Fully ranked & stored: {title} at {company} (Score: {eval_res.get('fit_score')}/100)")
    return eval_res

if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except:
        pass
    ap = argparse.ArgumentParser(description="Scrape and rank a job using Chrome CDP.")
    ap.add_argument("--id", required=True, help="Job ID in SQLite database")
    args = ap.parse_args()
    
    # Load API key from env or parent env file
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        api_key = pipeline.get_env_api_key() if 'pipeline' in sys.modules else None
    if not api_key:
        # Fallback manual import-style get key
        backend_env = Path(__file__).parent.parent / "backend" / ".env"
        if backend_env.exists():
            with open(backend_env, "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("OPENAI_API_KEY="):
                        api_key = line.split("=", 1)[1].strip()
                        break
                        
    if not api_key:
        sys.exit("Error: OPENAI_API_KEY not found.")
    os.environ["OPENAI_API_KEY"] = api_key
    
    try:
        run_scrape_and_rank(args.id)
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"❌ Failed: {e}", file=sys.stderr)
        sys.exit(1)
