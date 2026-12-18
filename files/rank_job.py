#!/usr/bin/env python3
"""
rank_job.py — score one job description against your resume + answer bank.

This is the safe, high-value core: it never touches LinkedIn. You feed it a JD
(text you already have) and it returns a structured fit assessment — exactly the
ranking we did by hand all session, automated.

Usage:
    export ANTHROPIC_API_KEY=sk-ant-...
    python rank_job.py --jd path/to/job_description.txt
    python rank_job.py --jd job.txt --resume ./resumes/Vikram_Singh_Master_Resume_v7.pdf

Deps:
    pip install anthropic pyyaml pypdf
"""

import argparse
import json
import os
import sys
from pathlib import Path

import yaml
from openai import OpenAI

MODEL = "gpt-4o"   # good cost/quality for scoring; swap to gpt-4o-mini for fast calls
ANSWER_BANK = "answer_bank.yaml"


def load_answer_bank(path: str = ANSWER_BANK) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def read_text(path: str) -> str:
    """Read a JD or resume. Extracts text from PDFs, otherwise reads plain text."""
    p = Path(path)
    if not p.exists():
        sys.exit(f"File not found: {path}")
    if p.suffix.lower() == ".pdf":
        try:
            from pypdf import PdfReader
        except ImportError:
            sys.exit("Install pypdf to read PDFs: pip install pypdf")
        reader = PdfReader(str(p))
        return "\n".join(page.extract_text() or "" for page in reader.pages)
    return p.read_text(encoding="utf-8", errors="ignore")


def pick_resume(bank: dict, jd_text: str) -> tuple[str, str]:
    """Choose the resume variant whose keywords best match the JD."""
    jd_low = jd_text.lower()
    best, best_hits = None, -1
    for name, cfg in bank.get("resumes", {}).items():
        hits = sum(1 for kw in cfg.get("use_when", []) if kw in jd_low)
        if hits > best_hits:
            best, best_hits = name, hits
    cfg = bank["resumes"][best]
    return best, cfg["path"]


def build_prompt(bank: dict, resume_text: str, jd_text: str) -> str:
    exp = bank.get("experience_years", {})
    prefs = bank.get("preferences", {})
    rubric = {
        "remote_required": bank["filters"].get("require_remote"),
        "min_seniority": bank["filters"].get("min_seniority"),
        "candidate_years": exp,
        "expected_ctc_lpa": [prefs.get("expected_ctc_lpa_min"),
                             prefs.get("expected_ctc_lpa_max")],
    }
    return f"""You are screening a job for a specific candidate. Be blunt and accurate \
— do not flatter. Score how well THIS candidate fits THIS role.

CANDIDATE RESUME:
<resume>
{resume_text.strip()}
</resume>

CANDIDATE FACTS (their own stated answers — treat as ground truth):
<facts>
{json.dumps(rubric, indent=2)}
</facts>

JOB DESCRIPTION:
<jd>
{jd_text.strip()}
</jd>

Return ONLY a JSON object, no prose, with this exact shape:
{{
  "fit_score": <0-100 integer>,
  "verdict": "<strong fit | good fit | stretch | poor fit>",
  "matched_requirements": [<short strings>],
  "gaps": [<short strings: requirements the candidate does NOT clearly meet>],
  "company_or_posting_flags": [<e.g. heavily spammed, declining headcount, vague JD, agency/consultancy>],
  "is_remote": <true|false|null>,
  "seniority_band": "<junior|mid|senior|lead|unclear>",
  "salary_signal": "<any pay info in the JD, or 'none'>",
  "one_line_reason": "<one sentence>"
}}"""


def rank(jd_path: str, resume_path: str | None = None, bank_path: str = ANSWER_BANK) -> dict:
    bank = load_answer_bank(bank_path)
    jd_text = read_text(jd_path)

    if resume_path is None:
        variant, resume_path = pick_resume(bank, jd_text)
    else:
        variant = Path(resume_path).stem
    resume_text = read_text(resume_path)

    client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])
    response = client.chat.completions.create(
        model=MODEL,
        messages=[{"role": "user", "content": build_prompt(bank, resume_text, jd_text)}],
        max_tokens=1024,
        response_format={"type": "json_object"}
    )
    raw = response.choices[0].message.content.strip()
    raw = raw.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    result = json.loads(raw)
    result["recommended_resume"] = variant
    result["recommended_resume_path"] = resume_path
    return result


def main():
    ap = argparse.ArgumentParser(description="Score a job description against your profile.")
    ap.add_argument("--jd", required=True, help="Path to the job description (.txt or .pdf)")
    ap.add_argument("--resume", help="Override the auto-picked resume variant")
    ap.add_argument("--bank", default=ANSWER_BANK, help="Path to answer_bank.yaml")
    ap.add_argument("--json", action="store_true", help="Print raw JSON only")
    args = ap.parse_args()

    if "OPENAI_API_KEY" not in os.environ:
        sys.exit("Set OPENAI_API_KEY in your environment first.")

    r = rank(args.jd, args.resume, args.bank)

    if args.json:
        print(json.dumps(r, indent=2))
        return

    print(f"\n  {r['fit_score']}/100  —  {r['verdict'].upper()}")
    print(f"  {r['one_line_reason']}\n")
    print(f"  Resume to use : {r['recommended_resume']}  ({r['recommended_resume_path']})")
    print(f"  Remote        : {r['is_remote']}   Seniority: {r['seniority_band']}")
    print(f"  Salary signal : {r['salary_signal']}")
    if r["matched_requirements"]:
        print("\n  Matches:")
        for m in r["matched_requirements"]:
            print(f"    + {m}")
    if r["gaps"]:
        print("\n  Gaps:")
        for g in r["gaps"]:
            print(f"    - {g}")
    if r["company_or_posting_flags"]:
        print("\n  Flags:")
        for f in r["company_or_posting_flags"]:
            print(f"    ! {f}")
    print()


if __name__ == "__main__":
    main()
