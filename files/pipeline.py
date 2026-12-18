#!/usr/bin/env python3
"""
pipeline.py — orchestrates LinkedIn alert ingestion and pre-filtering.

Steps:
1. Run ingest_alerts.py to fetch new job links from LinkedIn email alerts.
2. Query SQLite jobs table for rows with status = 'new'.
3. Run a lightweight Claude API check to determine if the job matches basic filters
   (remote, seniority, stack) using only title, company, and email snippet.
4. Mark matching jobs as 'pending_jd' (ready for full scraping).
5. Mark non-matching jobs as 'skipped' with a reason.
"""

import os
import sys
import json
import sqlite3
import argparse
from pathlib import Path
from openai import OpenAI
import yaml

# Add current folder to path to import local modules
sys.path.append(str(Path(__file__).parent))
import ingest_alerts
import rank_job

ANSWER_BANK = Path(__file__).parent / "answer_bank.yaml"
DB_PATH = Path(__file__).parent / "jobs.db"
MODEL = "gpt-4o"  # standard fast model for pre-ranking

def get_env_api_key():
    """Attempt to find OPENAI_API_KEY from environment or parent .env files."""
    if "OPENAI_API_KEY" in os.environ:
        return os.environ["OPENAI_API_KEY"]
    
    # Try backend .env file
    backend_env = Path(__file__).parent.parent / "backend" / ".env"
    if backend_env.exists():
        with open(backend_env, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if line.startswith("OPENAI_API_KEY="):
                    return line.split("=", 1)[1].strip()
    return None

def load_answer_bank(path=ANSWER_BANK) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)

def run_pre_ranking(client: OpenAI, bank: dict, title: str, company: str, snippet: str) -> dict:
    """Evaluate if a job matches basic criteria using only title, company, and email snippet."""
    filters = bank.get("filters", {})
    prefs = bank.get("preferences", {})
    exp = bank.get("experience_years", {})
    
    prompt = f"""You are screening a job alert for a candidate. Perform a quick filter check.
CANDIDATE FACTS:
- Open to remote: {prefs.get('open_to_remote')}
- Min seniority target: {filters.get('min_seniority')}
- Candidate total experience: {exp.get('total_software')} years
- Candidate core skills: React, Next.js, Node.js, Python, FastAPI, AWS, RAG pipelines, Postgres, Shopify

JOB INFO:
- Title: {title}
- Company: {company}
- Alert Snippet: {snippet}

Evaluate if this job is worth fetching the full description for. Mark should_process=false ONLY if:
1. Candidate requires remote, but the title or snippet explicitly states it is Onsite, Hybrid, or requires relocation.
2. The role is completely unrelated to Software Development, AI/LLM engineering, Frontend, Backend, Full Stack (e.g. Sales, Marketing, Recruiter, HR, Hardware, unrelated fields).
3. The seniority is way too high or too low (e.g. explicitly an internship, or requires 10+ years/principal/staff level, whereas candidate has 3 years).
4. The company name is in this exclusion list: {filters.get('exclude_companies', [])}

Return ONLY a JSON object, no prose, with this exact shape:
{{
  "should_process": <true|false>,
  "reason": "<one sentence explanation why it passed or skipped>"
}}"""

    response = client.chat.completions.create(
        model=MODEL,
        messages=[{"role": "user", "content": prompt}],
        max_tokens=256,
        response_format={"type": "json_object"}
    )
    raw = response.choices[0].message.content.strip()
    raw = raw.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(raw)

def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except:
        pass
    ap = argparse.ArgumentParser(description="Run LinkedIn alert ingest and pre-ranking.")
    ap.add_argument("--days", type=int, default=3, help="How many days back to scan for emails")
    ap.add_argument("--skip-ingest", action="store_true", help="Skip email ingestion, process existing new jobs")
    args = ap.parse_args()
    
    api_key = get_env_api_key()
    if not api_key:
        sys.exit("Error: OPENAI_API_KEY not found in environment or backend/.env file.")
    os.environ["OPENAI_API_KEY"] = api_key
    
    # 1. Run email alert ingestion
    if not args.skip_ingest:
        print("📥 Running email alert ingestion...")
        try:
            # Load environment variables for IMAP from backend/.env if needed
            backend_env = Path(__file__).parent.parent / "backend" / ".env"
            if backend_env.exists():
                with open(backend_env, "r", encoding="utf-8", errors="ignore") as f:
                    for line in f:
                        if "=" in line and not line.startswith("#"):
                            k, v = line.split("=", 1)
                            k, v = k.strip(), v.strip()
                            if k in ["IMAP_HOST", "IMAP_USER", "IMAP_PASS"]:
                                os.environ[k] = v
            
            found, inserted = ingest_alerts.ingest(args.days, str(DB_PATH))
            print(f"✅ Ingest completed: {found} job links seen, {inserted} new jobs added.")
        except Exception as e:
            print(f"⚠️ Email ingestion failed: {e}", file=sys.stderr)
            print("Proceeding with pre-ranking step for any existing 'new' jobs...")

    # 2. Query 'new' jobs from SQLite
    con = sqlite3.connect(DB_PATH)
    cursor = con.cursor()
    cursor.execute("SELECT job_id, title, company, snippet FROM jobs WHERE status = 'new'")
    new_jobs = cursor.fetchall()
    
    if not new_jobs:
        print("✨ No new jobs to rank. Pipeline completed.")
        con.close()
        return

    print(f"🔍 Found {len(new_jobs)} new job(s) to pre-filter...")
    
    client = OpenAI(api_key=api_key)
    bank = load_answer_bank()
    
    skipped_count = 0
    passed_count = 0
    
    for job_id, title, company, snippet in new_jobs:
        snippet = snippet or ""
        print(f"Evaluating: {title} at {company}...", end="", flush=True)
        try:
            eval_res = run_pre_ranking(client, bank, title, company, snippet)
            should_proc = eval_res.get("should_process", True)
            reason = eval_res.get("reason", "Passed pre-filtering")
            
            if should_proc:
                print(" ✅ PASSED (Pending JD)")
                cursor.execute(
                    "UPDATE jobs SET status = 'pending_jd', one_line_reason = ? WHERE job_id = ?",
                    (reason, job_id)
                )
                passed_count += 1
            else:
                print(" ❌ SKIPPED")
                cursor.execute(
                    "UPDATE jobs SET status = 'skipped', one_line_reason = ? WHERE job_id = ?",
                    (reason, job_id)
                )
                skipped_count += 1
        except Exception as e:
            print(f" ⚠️ ERROR: {e}")
            
    con.commit()
    con.close()
    
    print(f"\nPipeline finished. Passed to review queue: {passed_count}. Filtered out: {skipped_count}.")

if __name__ == "__main__":
    main()
