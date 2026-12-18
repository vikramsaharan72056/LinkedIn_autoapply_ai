# AutoApply AI — LinkedIn Easy Apply pipeline: functional spec and build plan

## Target workflow (what the app must do, end to end)

1. **Pick a job from the LinkedIn Jobs tab already open in your Chrome.**
   The backend attaches to your running Chrome over the DevTools protocol (port 9222).
   It never launches its own browser, so LinkedIn sees your normal logged-in session.
   On the Jobs search / collections page it scans every job card, opens each one, reads
   title, company, location, applicant count, Easy Apply flag and the full description,
   and ranks the cards with a fast local pre-score (role / tech-stack / remote / not-yet-applied).
   You pick jobs from that ranked list, or just process the job currently open in the pane.

2. **Assess the job against your master resume with Claude Desktop.**
   The app ships an MCP server. Add it to Claude Desktop once; then a Claude Desktop
   session calls `list_pending_jobs`, `get_job`, `get_master_resume`, `get_answer_bank`
   and returns a structured assessment via `submit_assessment`:
   fit score, verdict, matched skills, gaps, a tailored resume (structured JSON),
   a cover letter and answers to the job's likely screening questions.
   A second mode, "Claude API", runs the same assessment headlessly with the Anthropic SDK
   for when Claude Desktop is not open.

3. **Download the new resume.**
   The tailored resume JSON is rendered to a clean one/two-page PDF with pdf-lib,
   stored under `backend/generated/resumes/`, downloadable from the UI,
   and uploaded to LinkedIn during Easy Apply.

4. **Answer every question in the Easy Apply wizard.**
   Fields are resolved in this order: assessment answers → persistent answer bank
   (`backend/data/answer-bank.json`, seeded from your profile settings) → profile
   heuristics (phone, email, city, notice period, CTC, per-skill years) →
   Claude with full context (job description, tailored resume, profile, allowed options,
   numeric constraints). Every new answer is saved to the bank so each unique question is
   answered once. LinkedIn validation errors are read back and the field is re-answered.

5. **Submit.**
   At the Review step the wizard pauses, screenshots the form and asks you to confirm in
   the web UI (or auto-submits if you enable that in Settings). After clicking Submit it
   verifies LinkedIn's "application was sent" confirmation before marking the application
   APPLIED. Anything else is recorded as FAILED with the reason.

## Architecture changes

| Area | Before | After |
|------|--------|-------|
| Browser | Fresh headless Chromium, spoofed UA | `connectOverCDP` to your Chrome (`scripts/start-chrome.ps1`) |
| Job picking | Screenshot streaming + coordinate clicks | `LinkedInJobsService.scanJobList()` + `extractActiveJob()` |
| AI provider | OpenAI gpt-4o | Anthropic SDK (`claude-sonnet-5-5` default), plus Claude Desktop via MCP |
| Master resume | DB profile text only | `resumes/Master_Resume.txt` (auto-extracted from the PDF) with DB profile as fallback |
| Resume output | Static PDF chosen by a broken key lookup | Tailored PDF generated per job |
| Answers | Hardcoded dict, context-free AI | `AnswerService` with bank + heuristics + contextual Claude |
| Submit | Click immediately, assume success | Human gate, confirmation detection, correct status handling |

## Modules (backend/src/modules)

- `browser/` — `BrowserService`: CDP attach, find/open LinkedIn tab, status.
- `linkedin/` — `LinkedInJobsService` + controller: scan list, extract active job, open job by id.
- `assessment/` — types + validation, `AssessmentService` (pending queue, submit, API mode),
  `ResumeBuilderService` (PDF), controller (used by both the UI and the MCP server).
- `answers/` — `AnswerService`: resolution chain + persistent bank.
- `easy-apply/` — `EasyApplyService` + controller: wizard runner, confirm gate, submit verification.
- `ai/` — rewritten on Anthropic SDK.
- `settings/` — new sections: `profile` (answer bank seed), `assessment`, `apply`, `chrome`.
- `mcp-server/server.mjs` (backend root) — stdio MCP server for Claude Desktop, talks to the REST API.

Removed: `apply-engine/` (old Playwright service + unused strategies), screenshot streaming,
coordinate-click browser actions, review-by-company-name promise map.

## Data model additions

- `Job`: `linkedinJobId`, `isEasyApply`, `alreadyApplied`, `applicantsText`, `postedText`,
  `preScore`, `assessmentStatus` (none|pending|done|skipped), `assessment` (jsonb),
  `assessmentScore`, `assessmentVerdict`, `assessedBy`, `assessedAt`.
- `Application`: new statuses `assessed`, `applying`, `awaiting_confirmation`, `failed`, `skipped`;
  `resumeJson`, `screenshotPath`, `submissionConfirmed`, `screeningQA[].source`.

## Frontend

- `Apply` page rebuilt as the pipeline console: Chrome connection → Scan → ranked job table →
  Assess (Desktop queue or API) → Review (score, gaps, resume download, cover letter, answers) →
  Apply → Confirm-submit modal with screenshot.
- `Profile` page gains the Answer Bank editor (identity, preferences, per-skill years, canned answers).
- `Settings` gains assessment mode, auto-submit, CDP URL.

## Verification

- Backend and frontend compile with `tsc`.
- Unit tests for the pure logic: answer matching/heuristics, assessment validation,
  resume PDF generation, LinkedIn pre-scoring.
- Live LinkedIn run requires Postgres + Redis (docker compose) and Chrome started via the script;
  steps are in README.md.

## Later: local assessment engine (replace Claude Desktop for the common case)

Saved 2026-10-05. Rule: the Anthropic API is never called for assessments; Claude Desktop (MCP) is the
only AI path today. Goal: a deterministic local engine that produces the same assessment payload
(score, verdict, strengths/gaps/red flags, tailored resume, cover note, screening answers) so Autopilot
is fully hands-free, with Claude Desktop kept only as a fallback.

| Step | What | Effort |
|---|---|---|
| 1 | Structured master resume: `backend/data/master-resume.json` (roles, bullets tagged with skills, skills table with years). One-time, user reviews. | 0.5 d |
| 2 | JD parser: ~200-term tech dictionary with synonyms; regexes for years required, seniority, location/remote, salary, notice, must-haves, red-flag phrases ("apply via form", "unpaid", "US hours", "contract only"). | 1 d |
| 3 | Scorer + verdict: weighted skill match, penalties for missing must-haves / seniority / location; outputs score, verdict, strengths, gaps, red flags. Calibrate against the ~25 jobs Claude already scored (stored in `jobs.assessment`). | 0.5 d |
| 4 | Resume tailoring: pick bullets by tag overlap, reorder skills to lead with matches, summary template -> existing `resume-builder` PDF. | 1 d |
| 5 | Cover note template (role, company, top 3 matched skills) + screening answers from answer bank / profile heuristics / years-per-skill from step 1. | 0.5 d |
| 6 | Confidence score per local assessment; below threshold or unusual free-text requirement -> queue for Claude Desktop. Settings switch: `assessment.engine = local | claude-desktop | local-with-fallback`. UI shows `assessedBy: local`. | 0.5 d |

Total ~4-5 working days. Start with step 1 so the resume JSON can be reviewed first.

## Later: Cutshort alongside LinkedIn

Saved 2026-10-05. Cutshort (cutshort.io) is a website, not a Store app, so it runs in the user's Chrome
over CDP (port 9222, `scripts/start-chrome.ps1`) with the user already logged in. Same single-client rule
as the LinkedIn app: one Playwright connection per browser, shared view lock. Assessment stays on the
Claude Desktop queue (or the local engine above); nothing here calls the Anthropic API.

| Step | What | Effort |
|---|---|---|
| 1 | Browser: second CDP target in `BrowserService` (`kind: 'chrome'`), `platform`-aware `getPage(platform)`; status card shows both connections. | 0.5 d |
| 2 | Cutshort job source: scan the open list page (`/jobs`, recommended, or a search) like `linkedin-jobs.service.ts`: card list -> details -> `Job` rows with `platform=cutshort`, `source=scan`, pre-score, `isEasyApply` = Cutshort "Apply" (in-site form) vs. external link. Replace the guessed selectors in `job-scraper/scrapers/cutshort.scraper.ts` with ones verified live. | 1 d |
| 3 | Email: Cutshort job-alert / "jobs matching your profile" mails in the IMAP watcher (sender `cutshort.io`), same one-job-per-alert rule, stubs with `platform=cutshort`. | 0.5 d |
| 4 | Cutshort apply engine (`modules/cutshort-apply/`): Apply button -> in-site modal (cover note textarea, screening questions, notice period/CTC/location radios, resume select or upload). Reuse `AnswerService`, the ask-the-user question modal, confirmation gate, success detection ("Applied" badge / toast), closed/already-applied detection. | 1.5 d |
| 5 | Pipeline: `Application.platform`-aware dispatch in Autopilot and the Apply button (`EasyApplyService` for linkedin, Cutshort engine for cutshort); daily cap shared across platforms; UI badges `linkedin` / `cutshort`, platform filter on the job table. | 0.5 d |
| 6 | Verify live: two Cutshort submissions end to end; record DOM quirks in memory like the LinkedIn ones. | 0.5 d |

Total ~4-5 working days. Open question for the user: Cutshort "One-click apply" (profile-based, no form) vs.
always filling the full form with the tailored resume; default to the full form so the tailored PDF is sent.


## Hirist dimension (hirist.tech), started 2026-10-24

Hirist is a website, so it runs in the AutoApply Chrome profile (`scripts/start-chrome.ps1 -Url https://www.hirist.tech/`,
DevTools port 9222; log in once there). Chrome takes several DevTools clients, so this is independent of the LinkedIn app's
single-client rule. Module: `backend/src/modules/hirist`.

| Phase | What | Status |
|---|---|---|
| 1 | Browser connection + own view lock (`HiristBrowserService`), feed scan (`/jobfeed?page=N`, schema.org ItemList + cards), job capture (schema.org JobPosting: title, company, description, location, dates; Applied / closed detection), pre-score, jobs in the same table (`platform = hirist`, `source = hirist`, `isEasyApply = true`), board button "Scan Hirist feed", `hirist` badge, open-in-Chrome, settings (`hirist.*`), session step `hirist` | done |
| 2 | Assessment: unchanged (Claude Desktop reads the same queue; tailored resume PDF as for LinkedIn) | done by design |
| 3 | Apply engine (`HiristApplyService`): Apply button -> questionnaire dialog (MUI) -> answers from assessment / bank / profile -> resume upload when asked -> confirmation gate (screenshot) -> Submit -> "Applied" verification; dispatched from `EasyApplyService.apply()` for `platform = hirist`, so Autopilot, verify-then-apply and the board's Apply work unchanged | built; first live run to be watched from the board (the questionnaire markup was not observed yet) |
| 4 | Hirist job-alert emails (jobs@hirist.tech) into the email watcher | todo |
| 5 | Extra list pages (categories / keywords) per settings `hirist.listUrls`; HR contact for Hirist jobs is the "Posted by" recruiter (no messaging on Hirist; email only when the posting shows one) | listUrls done; recruiter outreach todo |

## Board split per platform (2026-10-24)

Top navbar with one tab per platform (LinkedIn | Hirist); each tab is its own board, job list, scans and applications ("total separation").
LinkedIn stays at the root paths; Hirist lives under `/hirist` (`/hirist/apply`, `/hirist/applications`). Profile and Settings are shared.
`frontend/src/lib/platform.tsx` (`usePlatform()`) decides the platform from the URL; the job table reads `GET /linkedin/jobs?platform=...`.
Rule for new pages and cards: declare the platform (hide on the other board or key the query by platform); new sources get a new tab.

## Job Search framework track (2026-10-25)

The open-source ai-job-search framework (Claude Code workflow: scrape -> rank -> apply = reviewed LaTeX CV + cover letter with
PDF/ATS checks -> interview -> outcome; never submits) runs as a third, separate tab. Vendored at `jobsearch/` (own git history,
git-ignored by this repo), profile files populated from the master resume, `cv/main.tex` generated. Backend `modules/jobsearch`
runs its slash commands headless through the Claude Code CLI with the workspace's own tool allow-list and streams the events to the
board; it reads back `job_search_tracker.csv`, `job_scraper/seen_jobs.json` and `documents/applications/*`.
Runs are launched through `backend/scripts/detach.cjs` (outside the backend's process tree) and tailed from `data/jobsearch/runs/<id>.jsonl`, so backend restarts do not end them; the service re-attaches on start-up.
Drain lane: `POST /jobsearch/drain {minScore, maxApply, skipScrape, skipRank}` runs scrape -> rank -> /apply per qualifying job sequentially (terminal state for this lane is tracker status `drafted`; the owner submits on the portal); `GET /jobsearch/drain/status`, `POST /jobsearch/drain/stop`. The drain state lives in `data/jobsearch/drain.json` and resumes after a restart. The headless runs need the LaTeX tools in `settings.jobsearch.extraAllowedTools` (defaults now include lualatex/xelatex/pdfinfo/pdftotext and the shell helpers).

Toolchain per user: Bun (`irm bun.sh/install.ps1`), MiKTeX (`winget install MiKTeX.MiKTeX --scope user`), pdftotext (present).
Open: accept the Claude Code trust dialog once inside `jobsearch/` (optional; `--allowedTools` covers headless runs), Hirist as a
portal CLI for the framework (`/add-portal`), Gmail sync needs the Gmail MCP.

## Engineering quality track (from the framework, without removing features)

| Item | What | Status |
|---|---|---|
| Posting guard | `assessment/posting-guard.ts` at LinkedIn + Hirist capture; `guardRisk`/`guardFindings` on jobs; warning in the Claude Desktop context; Autopilot skips 'high'; red badge on the board; first rescan found a real injection (Procindex) | done 2026-10-25 |
| Resume PDF check | `assessment/resume-check.ts` (pdf-parse + pdf-lib page count + pdftotext fallback) after every build; `applications.resumeCheck`; shown on the job panel; apply gate + Autopilot skip when failing; `POST /assessment/quality-rescan` | done 2026-10-25 |
| Tests + CI | 9 suites / 53 tests (posting guard, resume check, years parsing, tracker CSV, + existing); `.github/workflows/ci.yml` (typecheck, tests, board build, tracked-file hygiene); `scripts/check.ps1` locally | done 2026-10-25 |
| Outcomes from email | Classify application-status mails (interview, rejection) from the watcher into application status with owner approval | later |
