#!/usr/bin/env python3
"""
dashboard.py — FastAPI backend for the safe core review dashboard.
"""

import os
import sys
import json
import sqlite3
import asyncio
import subprocess
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.templating import Jinja2Templates
import yaml

# Add current folder to path
sys.path.append(str(Path(__file__).parent))
import scrape_attended

app = FastAPI(title="AutoApply AI - Review Dashboard")

# Set up templates directory
TEMPLATES_DIR = Path(__file__).parent / "templates"
TEMPLATES_DIR.mkdir(exist_ok=True)
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))

DB_PATH = Path(__file__).parent / "jobs.db"
thread_executor = ThreadPoolExecutor(max_workers=4)

def get_db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con

@app.on_event("startup")
def startup_event():
    # Make sure DB is initialized
    import ingest_alerts
    ingest_alerts.init_db(str(DB_PATH))

@app.get("/", response_class=HTMLResponse)
async def get_dashboard(request: Request):
    return templates.TemplateResponse(request=request, name="dashboard.html")

@app.post("/run-pipeline")
async def api_run_pipeline():
    """Runs pipeline.py in the background."""
    script_path = Path(__file__).parent / "pipeline.py"
    try:
        subprocess.Popen([
            sys.executable, 
            str(script_path), 
            "--days", "3"
        ])
        return {"status": "success", "message": "Email alert ingest & pre-ranking pipeline started."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to launch pipeline script: {e}")

@app.get("/api/jobs")
async def get_jobs():
    con = get_db()
    cursor = con.cursor()
    cursor.execute("""
        SELECT * FROM jobs 
        ORDER BY 
            CASE status 
                WHEN 'ranked' THEN 1 
                WHEN 'pending_jd' THEN 2 
                WHEN 'new' THEN 3 
                WHEN 'applied' THEN 4
                ELSE 5 
            END ASC,
            fit_score DESC, 
            found_at DESC
    """)
    rows = cursor.fetchall()
    con.close()
    
    jobs = []
    for r in rows:
        job = dict(r)
        # Parse JSON fields
        for field in ["matched_requirements", "gaps", "flags", "screening_qa"]:
            if job.get(field):
                try:
                    job[field] = json.loads(job[field])
                except:
                    job[field] = []
            else:
                job[field] = []
        jobs.append(job)
        
    return JSONResponse(jobs)

@app.post("/api/jobs/add")
async def api_add_job(request: Request):
    """Manually add a job by its LinkedIn URL."""
    payload = await request.json()
    url = payload.get("url", "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="URL cannot be empty.")
    
    import re
    from datetime import datetime
    # Match standard linkedin job URLs
    m = re.search(r"jobs/view/(\d+)", url)
    if not m:
        m = re.search(r"currentJobId=(\d+)", url)
    if not m:
        m = re.search(r"view/(\d+)", url)
    if not m:
        m = re.search(r"(\d{9,12})", url)
        
    if not m:
        raise HTTPException(status_code=400, detail="Could not parse a valid LinkedIn Job ID from the URL.")
        
    job_id = m.group(1)
    canonical_url = f"https://www.linkedin.com/jobs/view/{job_id}/"
    
    con = get_db()
    cursor = con.cursor()
    try:
        cursor.execute(
            "INSERT INTO jobs (job_id, url, status, source, found_at) VALUES (?, ?, 'pending_jd', 'manual', ?)",
            (job_id, canonical_url, datetime.now().isoformat(timespec="seconds"))
        )
        con.commit()
        con.close()
        return {"status": "success", "job_id": job_id}
    except sqlite3.IntegrityError:
        con.close()
        raise HTTPException(status_code=400, detail=f"Job ID {job_id} already exists in the database.")
    except Exception as e:
        con.close()
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/jobs/{job_id}/scrape-attended")
async def api_scrape_attended(job_id: str):
    """Triggers the Playwright CDP scraper and Claude deep ranking."""
    loop = asyncio.get_event_loop()
    try:
        # Run the CPU/network-bound scrape & rank function in ThreadPoolExecutor
        result = await loop.run_in_executor(
            thread_executor, 
            scrape_attended.run_scrape_and_rank, 
            job_id
        )
        return {"status": "success", "result": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/jobs/{job_id}/apply-assist")
async def api_apply_assist(job_id: str):
    """Spawns apply_assist.py as a non-blocking process."""
    script_path = Path(__file__).parent / "apply_assist.py"
    try:
        # Run apply_assist.py in a background process
        subprocess.Popen([
            sys.executable, 
            str(script_path), 
            "--id", 
            job_id
        ])
        return {"status": "success", "message": "Attended apply assist started in background Chrome."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to launch assist script: {e}")

@app.post("/api/jobs/{job_id}/save-jd")
async def api_save_jd(job_id: str, request: Request):
    """Saves pasted JD text directly and re-ranks the job via Claude."""
    payload = await request.json()
    jd_text = payload.get("jd_text", "").strip()
    if not jd_text:
        raise HTTPException(status_code=400, detail="Job description text cannot be empty.")
        
    con = get_db()
    cursor = con.cursor()
    cursor.execute("UPDATE jobs SET jd_text = ? WHERE job_id = ?", (jd_text, job_id))
    con.commit()
    con.close()
    
    # Run ranking (uses scrape_attended logic but reads the newly saved jd_text from DB)
    loop = asyncio.get_event_loop()
    try:
        # Trick scrape_attended to not fetch from web if jd_text exists?
        # Actually, let's write a direct function to rank in background
        # We can bypass CDP scraping if we modify scrape_attended slightly,
        # or we just write a local re-rank function in this file.
        result = await loop.run_in_executor(
            thread_executor,
            rerank_job_with_jd,
            job_id,
            jd_text
        )
        return {"status": "success", "result": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to rank pasted JD: {e}")

@app.post("/api/jobs/{job_id}/update")
async def api_update_job(job_id: str, request: Request):
    """Updates fields like status, cover_letter, and screening_qa in DB."""
    payload = await request.json()
    status = payload.get("status")
    cover_letter = payload.get("cover_letter")
    screening_qa = payload.get("screening_qa")
    
    con = get_db()
    cursor = con.cursor()
    
    updates = []
    params = []
    
    if status:
        updates.append("status = ?")
        params.append(status)
    if cover_letter is not None:
        updates.append("cover_letter = ?")
        params.append(cover_letter)
    if screening_qa is not None:
        updates.append("screening_qa = ?")
        params.append(json.dumps(screening_qa))
        
    if not updates:
        con.close()
        return {"status": "ignored"}
        
    params.append(job_id)
    query = f"UPDATE jobs SET {', '.join(updates)} WHERE job_id = ?"
    cursor.execute(query, tuple(params))
    con.commit()
    con.close()
    return {"status": "success"}

def rerank_job_with_jd(job_id: str, jd_text: str) -> dict:
    """Helper to run Claude ranking on database entries without loading CDP browser."""
    con = get_db()
    cursor = con.cursor()
    cursor.execute("SELECT url, title, company FROM jobs WHERE job_id = ?", (job_id,))
    row = cursor.fetchone()
    if not row:
        con.close()
        raise ValueError(f"Job ID {job_id} not found.")
    url, title, company = row
    
    # Call OpenAI API
    import rank_job
    from openai import OpenAI
    from datetime import datetime
    
    bank = scrape_attended.load_answer_bank()
    variant, resume_path = rank_job.pick_resume(bank, jd_text)
    resume_text = rank_job.read_text(resume_path)
    
    api_key = os.environ.get("OPENAI_API_KEY")
    client = OpenAI(api_key=api_key)
    
    print(f"Ranking pasted JD for {title} at {company}...")
    eval_res = scrape_attended.run_deep_ranking(client, bank, resume_text, jd_text, title, company)
    
    cursor.execute("""
        UPDATE jobs SET
            jd_text = ?,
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
        jd_text,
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
    return eval_res

if __name__ == "__main__":
    import uvicorn
    # Load API key from env or parent env file
    api_key = os.environ.get("OPENAI_API_KEY")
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
        print("Warning: OPENAI_API_KEY not found. OpenAI re-ranking will fail until set in environment.")
    else:
        os.environ["OPENAI_API_KEY"] = api_key
        
    print("Starting FastAPI review dashboard on http://localhost:8000 ...")
    uvicorn.run(app, host="127.0.0.1", port=8000)
