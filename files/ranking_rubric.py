"""
ranking_rubric.py — a discriminating fit-scoring prompt for the Claude ranking call.

Fuses recruiter-grade rubric screening (gaps, required vs preferred, hard band caps,
spammy company flags) with the custom cover letter and screening answer generator.
"""

from __future__ import annotations
import json

RANKING_SYSTEM = (
    "You are a ruthless, experienced technical recruiter screening ONE candidate "
    "against ONE job. Your job is to DISCRIMINATE: a queue where everything scores "
    "75 is worthless. Cite specific evidence, never inflate, and use the full 0-100 "
    "range. If you cannot find evidence for a requirement, it is missing — do not "
    "give the benefit of the doubt. Output JSON only, no prose."
)

_SCORING_RUBRIC = """\
SCORING METHODOLOGY — follow in order:

1) EXTRACT every concrete requirement from the JD. Classify each:
   - "required": JD frames it as must / required / minimum / essential / "X+ years",
     OR it is a core day-to-day responsibility. When a hard skill is stated with a
     years-minimum, it is REQUIRED.
   - "preferred": framed as nice-to-have / bonus / plus / preferred / "a plus".
   Ignore fluff ("rockstar", "fast-paced", "team player") — only concrete skills,
   tools, domains, years, seniority, and responsibilities count.

2) For each requirement set status against the resume + candidate facts:
   - "met": clear, direct evidence. Put the specific resume phrase or fact in evidence.
   - "partial": adjacent/transferable but not the exact thing asked (say why).
   - "missing": no evidence at all. evidence = "none found".
   Treat candidate facts (self-stated years per skill) as ground truth for years;
   use the resume for everything else.

3) SCORE on this anchored scale, then apply the caps below:
   90-100 : every required met with strong evidence, most preferred met.
   75-89  : every required met (some via credible partials), a few preferred.
   60-74  : exactly one required only PARTIAL, everything else met.
   45-59  : one or more required MISSING, or many partials across the board.
   25-44  : multiple required missing, or seniority/domain mismatch.
   0-24   : wrong role entirely.

HARD CAPS (apply after scoring — they override the band):
   - If ANY required is "missing": cap fit_score at 55.
   - If seniority_match is "under" or "over": cap at 65.
   - Do NOT cluster at 70-80. If your instinct says ~75, re-check: is a required
     item actually missing (score lower) or are all required met (score higher)?

VERDICT mapping: 80+ "strong fit", 65-79 "good fit", 45-64 "stretch", <45 "poor fit".
"""

_FLAG_GUIDE = """\
POSTING / COMPANY FLAGS — list only those with evidence:
   - "heavily_spammed": applicant_count high relative to posted_age_days
     (e.g. hundreds of applicants on a <7-day-old post, or 1000+ total).
   - "reposted" / "boilerplate_jd": generic, vague, or templated description.
   - "agency_or_consultancy": company applies/staffs on behalf of clients.
   - "declining_company": company_headcount_2yr_pct is negative (note the figure).
   - "salary_below_target": JD salary clearly under the candidate's expected range.
   - "location_contradiction": titled remote but body implies on-site, or vice versa.
"""

_SCHEMA = """\
Return ONLY this JSON (no markdown fences):
{
  "requirements": [
    {"text": "<requirement>", "kind": "required|preferred",
     "status": "met|partial|missing", "evidence": "<resume phrase / fact, or 'none found'>"}
  ],
  "required_total": <int>, "required_met": <int>, "required_partial": <int>, "required_missing": <int>,
  "preferred_total": <int>, "preferred_met": <int>,
  "fit_score": <0-100 int>,
  "verdict": "strong fit|good fit|stretch|poor fit",
  "biggest_gap": "<the single most important partial/missing required item, or 'none'>",
  "is_remote": <true|false|null>,
  "seniority_band": "junior|mid|senior|lead|unclear",
  "seniority_match": "under|match|over|unclear",
  "salary_signal": "<pay info in the JD, or 'none'>",
  "posting_flags": [{"flag": "<key>", "evidence": "<why>"}],
  "recommended_action": "apply|review|skip",
  "one_line_reason": "<one blunt sentence>",
  "cover_letter": "<a polished 3-paragraph cover letter tailored to the company/JD, under 300 words. Keep it sounding natural, professional, and candidate-grounded.>",
  "screening_qa": [
    {
      "question": "<standard or custom screening question likely to appear, e.g. Notice period, Expected Salary, Years with React, Location, etc.>",
      "answer": "<accurate answer based on Candidate Facts/Resume. Keep answer short and precise.>"
    }
  ]
}
"""


def build_ranking_prompt(candidate_facts: dict, resume_text: str, jd_text: str,
                         posting_meta: dict | None = None) -> str:
    meta = json.dumps(posting_meta or {}, indent=2)
    return f"""{_SCORING_RUBRIC}
{_FLAG_GUIDE}
CANDIDATE FACTS (self-stated, ground truth for years):
<facts>
{json.dumps(candidate_facts, indent=2, default=str)}
</facts>

CANDIDATE RESUME (evidence source):
<resume>
{resume_text.strip()}
</resume>

POSTING METADATA (use for flags; may be empty):
<meta>
{meta}
</meta>

JOB DESCRIPTION:
<jd>
{jd_text.strip()}
</jd>

{_SCHEMA}"""


def strip_fences(text: str) -> str:
    t = text.strip()
    return t.removeprefix("```json").removeprefix("```").removesuffix("```").strip()


def summarize(r: dict) -> str:
    """Human-readable console summary that surfaces the evidence, not just the score."""
    lines = [
        "",
        f"  {r['fit_score']}/100  —  {r['verdict'].upper()}   [{r['recommended_action']}]",
        f"  {r['one_line_reason']}",
        f"  required: {r['required_met']}/{r['required_total']} met "
        f"({r.get('required_partial',0)} partial, {r.get('required_missing',0)} missing)"
        f"   preferred: {r['preferred_met']}/{r['preferred_total']}",
        f"  remote: {r['is_remote']}   seniority: {r['seniority_band']} ({r['seniority_match']})",
        f"  biggest gap: {r['biggest_gap']}",
    ]
    missing = [q for q in r["requirements"] if q["status"] != "met"]
    if missing:
        lines.append("  unmet/partial required & preferred:")
        for q in missing:
            mark = "~" if q["status"] == "partial" else "x"
            lines.append(f"    {mark} [{q['kind']}] {q['text']}  ({q['evidence']})")
    if r.get("posting_flags"):
        lines.append("  flags:")
        for f in r["posting_flags"]:
            lines.append(f"    ! {f['flag']}: {f['evidence']}")
    lines.append("")
    return "\n".join(lines)
