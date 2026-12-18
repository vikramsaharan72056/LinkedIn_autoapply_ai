# AutoApply AI — LinkedIn Easy Apply with Claude

Pick jobs from the LinkedIn Jobs tab that is open in **your** Chrome, let Claude (Desktop
or API) assess each one against your master resume, generate a tailored resume PDF, answer
every Easy Apply question, pause for your confirmation, submit, and verify.

See [PLAN.md](PLAN.md) for the functional spec and architecture.

## How it works

```
Your Chrome (LinkedIn Jobs)  <-- CDP -->  NestJS backend  <-- REST/WS -->  React UI
                                              |  ^
                                   MCP (stdio)|  | REST
                                              v  |
                                        Claude Desktop      or      Anthropic API
```

1. **Scan** — the backend attaches to your Chrome (DevTools port 9222), reads every job card on
   the open Jobs search page, opens each one, stores title / company / JD / applicants /
   Easy Apply flag and pre-scores it locally. Or capture just the job you have open. The other
   sources feed the same list: LinkedIn job-alert emails, the app's notifications, hiring contacts,
   hiring posts in your **home feed** (`POST /linkedin/scan-feed`, "Scan feed", `scan the feed`, every session: the
   LinkedIn jobs they link to are imported; the others become *Feed leads* under the jobs list with author, email
   address and apply link, for you to message, email or follow up and then mark), and your own **Saved jobs** in
   the LinkedIn app (the Job tracker's Saved chip plus the In Progress drafts you started;
   `POST /linkedin/scan-saved`, the "Scan saved jobs" button, the `scan my saved jobs` command, and
   every session). Saved jobs are your picks, so the Easy Apply ones are queued for assessment
   regardless of pre-score; external-apply, closed and already-applied ones are reported and skipped.
2. **Assess** — queue jobs for Claude Desktop ("Queue top 10" / "Queue all" on the board, or tick
   rows; Autopilot queues on its own too). In Claude Desktop say
   *"Assess my pending AutoApply jobs, 10 at a time"*. Claude calls the `autoapply` MCP tools:
   `get_assessment_batch` (the shared context once plus the next 10 queued jobs) and
   `submit_assessments` (several at once, each validated on its own), repeating until the queue
   is empty; `get_assessment_context` / `submit_assessment` remain for a single job. Each
   assessment returns a score, verdict, gaps, a tailored resume (structured), a cover letter and
   pre-answered screening questions.
3. **Resume** — the tailored resume keeps the master's depth: the app measures the master
   (`backend/src/modules/assessment/resume-targets.ts`, `node backend/scripts/measure-master.mjs`) and gives Claude
   RESUME DEPTH TARGETS (words per summary, bullets per role, words per bullet, skills, projects, two pages) plus the
   LinkedIn profile wording; a submission below the targets is rejected with the measured shortfall. It is rendered to PDF (`backend/generated/resumes/`),
   downloadable from the UI and uploaded to LinkedIn automatically.
4. **Answer** — each wizard field is resolved from: Claude's screening answers → your
   persistent answer bank → profile heuristics (phone, CTC, notice, years per skill) →
   Claude with the full job context. New answers are remembered. Validation errors are
   read back and fixed.
5. **Submit** — the wizard pauses at Review with a screenshot; you confirm in the UI (or enable
   auto-submit). The app only marks APPLIED after LinkedIn shows "application was sent".

## Setup

### 1. Infrastructure

```powershell
docker compose up -d            # Postgres 16 + Redis 7
```

### 2. Backend

```powershell
cd backend
copy .env.example .env          # fill DB password; ANTHROPIC_API_KEY optional
npm install
npm run start:dev               # http://localhost:3000  (Swagger: /docs)
```

#### Two processes: LinkedIn + core, and the Hirist worker

The backend is one codebase run as two processes so that a change to one job platform never interrupts the other:

| Process | Role (`AUTOAPPLY_ROLE`) | Port | Restarted by changes under |
|---|---|---|---|
| LinkedIn + core (database, assessment, applications, outreach, sessions, autopilot, board API) | `linkedin` | 3000 | everything in `dist/` except `dist/modules/hirist` |
| Hirist worker (its own Chrome on DevTools 9222, scan + apply) | `hirist` | 3002 | `dist/modules/hirist` plus the shared pieces it loads (settings, answers, gateways, database, common) |

`npm run build:watch` compiles once for both; `npm run start:linkedin` and `npm run start:hirist` run
`scripts/role-runner.mjs`, which restarts its process only when a watched compiled file really changes (content
hash, so a rebuild that rewrites identical files is ignored). `scripts\start-all.ps1` starts all three windows.
The board and the phone keep talking to port 3000: the core forwards `/hirist/*` to the worker and the worker
relays its socket events to the core (`POST /events/relay`), so Hirist progress shows on the same board. Both
processes share the Postgres database (only the core syncs the schema) and `data/answer-bank.json` (merged on
write). `npm run start:dev` still runs everything in one process (role `all`) when you prefer that.
### 3. Frontend

```powershell
cd frontend
npm install
npm run dev                     # http://localhost:5173
```

### 4. The LinkedIn host: the Windows app, or Chrome

The backend attaches over the DevTools protocol to whichever is running. It tries the
LinkedIn Windows app first (port 9333), then Chrome (port 9222).

**Option A: LinkedIn for Windows app (Microsoft Store, the one pinned on your taskbar).**
The app is a WebView2 shell, and WebView2 accepts a per-executable debugging flag through a
registry override, so only `LinkedIn.exe` is affected. Run once per session:

```powershell
.\scripts\start-linkedin-app.ps1            # writes the HKCU override, restarts the app
.\scripts\start-linkedin-app.ps1 -Scope Machine   # from an elevated shell if HKCU\Software\Policies is locked
.\scripts\start-linkedin-app.ps1 -Remove    # undo
```

You stay logged in with the app's own session. Open **Jobs** in the app.

**Option B: Chrome.** Chrome 136+ ignores `--remote-debugging-port` on the default profile,
so this uses a dedicated profile:

```powershell
.\scripts\start-chrome.ps1
```

Log in to LinkedIn in that window (first time only) and open **Jobs** with a search.
The Apply page shows which host it connected to.

### 5. Master resume

Put `Master_Resume.txt` (or `Master_Resume.pdf`, text is extracted automatically) in
[resumes/](resumes/). Variants like `AI_Resume.txt`, `MERN_Resume.txt` are also sent to Claude
so it can pick the closest base.

### 6. Claude Desktop (MCP)

The Claude Desktop app pinned on your taskbar is the assessment engine. Register the MCP
server with one command (it finds the Store or classic config and merges the entry):

```powershell
.\scripts\install-claude-mcp.ps1            # add -Restart to relaunch Claude Desktop
```

That writes the following into `claude_desktop_config.json` (Store build:
`%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\`; classic: `%APPDATA%\Claude\`):

```json
{
  "mcpServers": {
    "autoapply": {
      "command": "node",
      "args": ["D:\\Latest_Projects\\auto\\autoapply-ai\\backend\\mcp-server\\server.mjs"],
      "env": { "AUTOAPPLY_API": "http://localhost:3000" }
    }
  }
}
```

Tools exposed: `get_assessment_batch`, `submit_assessments`, `list_pending_jobs`, `get_job`, `get_master_resume`, `get_answer_bank`,
`get_assessment_context`, `submit_assessment`, `skip_job`, `list_applications`,
`start_easy_apply`.

### 7. Your answers

Profile page → **Form answer profile** (name, phone, CTC, notice period, years per skill,
policies) and **Answer bank** (question → answer, reused forever). Settings page →
**LinkedIn Easy Apply engine** (CDP URL, assessment mode, auto-submit).

### 8. Email job alerts (optional)

LinkedIn emails you job alerts; the app can watch that mailbox, open each alert's
**See all jobs** link in the LinkedIn app, scan the list and capture the jobs linked in
the email. Gmail: create an **App Password** (Google Account → Security → 2-Step
Verification → App passwords), then in `backend/.env`:

```
EMAIL_IMAP_HOST=imap.gmail.com
EMAIL_IMAP_PORT=993
EMAIL_USER=you@gmail.com
EMAIL_APP_PASSWORD=xxxx xxxx xxxx xxxx
```

Restart the backend, then Settings → **LinkedIn email job alerts** → Watch mailbox.
The Apply page shows the alerts and a **Check now** button. Optionally set an
auto-queue threshold so good matches go straight to Claude Desktop.

### 9. Autopilot (unattended mode)

Settings → **Autopilot**. Each cycle (default every 10 min) it:

1. assesses new Easy Apply jobs with pre-score ≥ 60 (Claude API mode; in Desktop mode it
   queues them and waits for you to prompt Claude Desktop),
2. applies to assessed jobs with verdict "apply" and score ≥ 75, at most 3 per cycle and
   10 per day, submitting without confirmation **only** when every answer came from the
   assessment or your profile; anything with a low-confidence answer is held for you,
3. restarts the LinkedIn app if its DevTools port stops answering.

**Resume verification is compulsory** (Settings → LinkedIn Easy Apply engine, on by default):
nothing is submitted, by you or by Autopilot, until you have opened the tailored PDF for that job
and pressed **Resume verified** on the board (Apply page, assessment panel) or in the phone app.
A regenerated PDF needs a fresh check. Autopilot shows how many applications pass its guard rails
but wait for your check ("Resume to verify"), and the cycle summary lists their companies.

`scripts/start-all.ps1` brings up Docker, backend, UI and the LinkedIn app in one go
(add a shortcut to `shell:startup` for boot-time start).

## Daily use

1. `scripts/start-chrome.ps1` → LinkedIn Jobs search open.
2. UI → Apply → **Scan job list** (or **Capture open job**).
3. Tick the jobs you like → **Queue for Claude Desktop** → ask Claude to assess. **Assess first** (or the ⇈ button
   on a row) puts them at the top of the list Claude Desktop reads; `list_pending_jobs` shows those first, marked
   ASSESS FIRST, and takes a `search` filter so a company or title deep in a long queue can still be reached.
4. Click a job → read score / gaps / resume / cover letter → **Apply in Chrome**.
5. Review the screenshot and answers → **Submit application**.

## Verification

```powershell
cd backend;  npx tsc -p tsconfig.json --noEmit;  npx jest
cd frontend; npx tsc -b --noEmit
```

Unit tests cover answer matching, pre-scoring, assessment validation and PDF rendering.
A live run needs Postgres, Redis, the Chrome script and a logged-in LinkedIn tab.

## Layout

- `backend/src/modules/browser` — Chrome CDP attach
- `backend/src/modules/linkedin` — job list scan, active job capture, pre-score
- `backend/src/modules/assessment` — schema, master resume, PDF builder, Desktop/API intake
- `backend/src/modules/answers` — answer resolution chain + `backend/data/answer-bank.json`
- `backend/src/modules/easy-apply` — wizard engine, confirm gate, submit verification
- `backend/mcp-server/server.mjs` — Claude Desktop MCP server
- `frontend/src/pages/Apply.tsx` — the pipeline console
- `files/` — the older Python attended-mode scripts (kept for reference)

## Doctor (errors fixed as they appear)

`doctor/doctor.mjs` is a fourth process (`scripts\start-all.ps1` starts it; page at http://localhost:3010) that tails
`logsuild.log`, `logsackend.log` and `logs\hirist.log`, groups errors into incidents and, when auto-fix is on,
asks a headless Claude Code run (your Claude login, never the API key) to fix the code. Guard rails: a grace period
before it acts (the build going clean first closes the incident as self-resolved), no fix while an implicated file
was edited in the last minutes, a backup of the implicated files with **Revert the fix**, at most two attempts per
error signature and six fixes an hour, Claude limited to reading, editing and running `npx tsc`, and the compiler
re-run afterwards before an incident counts as fixed (a build error is confirmed by the next clean build, a runtime
error by not recurring for 30 minutes). Socket noise and browser-automation timeouts are recorded as "observed",
not fixed; `doctor/config.json` holds the ignore and observe-only patterns, the model and the caps. Nothing is
committed. Fix outcomes also show in the board's engine log, and a failed fix triggers the spoken alert.
## Hirist: the internal judge (no Claude Desktop)

Owner rule (2026-10-25): Hirist jobs need neither a Claude Desktop assessment nor a tailored resume. The
internal judge (`backend/src/modules/hirist-judge`) decides from the title and description: a MERN signal
(React, Node, Express, Mongo, TypeScript, full stack, ...) or a Python/AI signal (Python, Django, FastAPI,
LLM, LangChain, RAG, ML, ...) puts the job in scope, which gives it a rules-based score, an "apply" verdict and
an application carrying **one standing resume** (`resumes/Master_Resume.pdf` by default, copied to
`backend/generated/resumes/Hirist_Standing_Resume.pdf`); a job with neither signal is dropped as out of scope.
You verify the standing resume **once** in the "Hirist judge" card on the Hirist board ("This is my Hirist
resume"); from then on every in-scope Hirist job applies on its own through Autopilot and the Finish lane,
with no step from you (the only remaining hold is a required screening question the answer bank cannot answer
confidently). Autopilot runs the judge each cycle before it queues anything, and never queues Hirist jobs for
Claude Desktop while the judge is on; the keyword families are editable in the card. LinkedIn is untouched:
full Claude Desktop assessment, per-job tailored resume, per-job verification. Routes: `GET /hirist-judge/status`,
`POST /hirist-judge/settings`, `POST /hirist-judge/verify-resume {verified}`, `POST /hirist-judge/run`,
`POST /hirist-judge/test {title, jdText}`. Settings live in `backend/data/hirist-judge.json`.

## Finish everything (empty the lists)

One trigger drives every job of a board to a terminal state, applied or dropped, and keeps going until the list
is empty. Press **Start all** in the "Finish everything" card on the Apply page (web or phone), or say
`finish everything` / `empty the lists` / `finish the hirist jobs` / `finish everything, cap 30` in the command
bar. One lane per board (LinkedIn, Hirist, Job Search) runs side by side. Every pass a lane: drops what can never
be applied (closed, already applied, no Easy Apply, posting guard, pre-score below the assess floor, assessed
below the apply floor or without an "apply" verdict), queues every remaining unassessed job for Claude Desktop,
runs an Autopilot cycle while verified applications are ready, and nudges you when it is your turn (the Desktop
prompt, resume checks, held reviews). Nothing is submitted without your resume verification (unless that is
switched off in Settings) and the daily cap is respected: the lane pauses at the cap and resumes after midnight,
or when you raise the cap (the card's "Daily cap" field, persisted in Settings). The Job Search lane delegates
to the framework's own drain (scrape, rank, draft one application per qualifying job; drafts are submitted by
you on each portal). The run survives backend restarts (`backend/data/drain.json`). Routes: `GET /drain/status`,
`GET /drain/preview?lane=`, `POST /drain/start {lanes, dailyApplyCap}`, `POST /drain/stop {lanes}`.

## Daily LinkedIn post (one-tap approve)

- Claude Desktop writes one post a day. In a regular chat say: `Write today's LinkedIn post` (the morning session also
  asks for it together with the pending assessments). The MCP tools `get_post_brief` and `submit_post` carry the brief
  (today's post type, `resumes/voice.md`, the master resume, topics, hashtags, 21 hook formulas, recent posts) and
  the draft back.
- The backend cleans the draft (em dashes, stock "AI" vocabulary, invisible characters) and scores it on a five-check
  humanizer panel (port of linkedin-agent-skill, MIT - see `backend/data/posts/ATTRIBUTION.txt`). Drafts with
  `{{placeholders}}` or a FLAGGED verdict wait for you.
- The "Today's post" card on the Apply page shows the text, score and flags. Edit if you like, press **Approve & post**,
  and the backend publishes it through the LinkedIn app (feed > Start a post > Post). Posts are logged in
  `backend/data/posts/posts.json`. Settings > Daily LinkedIn post holds the topics, hashtags, weekday rotation and
  product blurb; `resumes/voice.md` holds how you write.

## Android app (the board on your phone)

`android/` is a native Expo app with the whole board: Apply (command bar, jobs, assessment panel, HR message,
sessions, today's post, autopilot, email alerts, engine log, question and review pop-ups), HR messages, Dashboard,
Applications, Analytics, Follow-ups, Profile, Settings, Answer bank and Commands. It is a remote control: the
engine, Claude Desktop and the LinkedIn app stay on the PC. Build the APK with `android\scripts\build-apk.ps1`
(per-user JDK + Android SDK under `%USERPROFILE%\android-toolchain`, no admin needed); the backend serves it at
`/generated/apk/autoapply.apk`. The board's **Settings > Phone app** card shows the address to open on the phone and
the **API token**: every request from another device must carry it (`x-api-token` header, or `?token=` for images
and the socket), while requests from the PC itself need nothing. Owner alerts are mirrored to registered phones
(`POST /push/register`, Expo push; a release APK needs the owner's Firebase file for push when the app is closed,
see `android/README.md`). Details, layout and the parity checklist: `android/README.md` and `android/PLAN.md`.

## Command bar (tell it what to do)

The box at the top of the Apply page takes plain sentences: `apply to jobs above 60, top 3`, `scan everything`,
`scan my saved jobs`, `scan the feed`, `assess ProductSquads first`, `show jobs above 70`, `prepare HR messages`, `send the HR message to Quik Hire`, `connect with Vaishnavi without a note`,
`publish today's post`, `update my headline`, `set the threshold to 65`, `start a session`, `stop applying`, `status`, `help`.
A local rule-based parser (no model, no network) maps the sentence to an action in the catalog
(`GET /commands/catalog`) and runs it through the existing modules. Safe actions start at once and report their result
in the bar; anything outward (HR messages, connection requests, publishing a post, profile edits) is parked under
"Waiting for your confirmation" with the exact text or change, and runs only when you press **Confirm and run**.
Company and contact names are resolved against the saved jobs and HR contacts. Claude Desktop has the same entry point
through the MCP tools `list_commands`, `run_command`, `run_action` and `get_command_status`, so a free-form request in a
chat ends up in the same pipeline, with the same confirmation rule. Routes: `POST /commands/run {text}`,
`POST /commands/interpret`, `POST /commands/action`, `POST /commands/:id/confirm`, `POST /commands/:id/reject`,
`GET /commands`, `GET /commands/pending`. History lives in `backend/data/commands.json`.

## LinkedIn profile updates (approval first)

`resumes/linkedin-profile-draft.md` holds the proposed headline, About text, experience entries and skills derived from the
master resume; `backend/data/linkedin-profile-plan.json` is the same plan in machine form. `POST /linkedin/profile/apply`
drives the app's own edit forms (intro dialog, About dialog, one form page per position). With `dryRun: true` (the default)
it fills every form, reports exactly what it would change and discards; only `dryRun: false` saves, and `sections` limits the
run (`headline`, `about`, `positions`, `add:<company>`, `position:<edit link text>`). The "Notify network" toggle on position
forms is switched off unless the plan sets `notifyNetwork`. `POST /linkedin/profile/debug-edit` describes any edit form
without saving.

## HR outreach (your Send trigger)

After every confirmed application the backend looks for the HR / hiring contact (the poster from the "People who are
hiring" scan, or a LinkedIn people search by company filtered to HR, talent and recruiting headlines) and drafts a
message of about 100 words from the assessment (`hrMessage`) or the master resume. It appears in the job panel under
"HR message" with the contact, an editable text box and **Send on LinkedIn**. Nothing is sent until you press that
button; the backend then opens the contact's message page in the LinkedIn app, types the text and sends it (or, when
messaging is not available, sends a connection request with the note trimmed to LinkedIn's limit). Records live in
`backend/data/outreach.json`; the session summary tells you how many messages are waiting. All messages are also listed in one place: **HR messages** in the sidebar (the badge is the number of drafts waiting for your Send) or the **HR messages** button at the top of the Apply page. The page groups them into waiting for your Send, no HR contact yet, sent, and skipped or failed, each with the same editable text and Send on LinkedIn button. Every contact row also shows the **connection request** state (not connected, request pending since a date, connected) with two buttons: **Send connection request** (with a note taken from the message unless you untick it) and **Check status**, which opens the profile and reads the state without sending anything. Pending requests are re-checked once per session (at most ten per session, each at most every 12 hours) and the spoken session summary names who accepted; **Check pending requests** on the HR messages page does the same on demand. The Windows LinkedIn app offers no Connect at all for some profiles (creator profiles show Follow, many 3rd-degree ones show only Message); the board then shows "No Connect offered by LinkedIn" and the message remains the way to reach them. The state is read from the profile's own controls, its More menu ("Remove connection" means connected) and, failing that, the person's card on the people search, which carries the degree badge and the Connect / Pending / Message control.

**Replies.** Every session opens the conversation of each sent message (at most ten per session, each contact at most every six hours) and records a reply when the last message is the contact's; **Check replies** on the HR messages page does it on demand, and a reply can also be pasted by hand on a sent item. A reply moves the record to **Replies needing your action** (first section of the page, badge in the header) and raises an owner alert. When the reply names an email address ("Send email to hr@company.com"), an email is drafted at once: recipient, subject, a body built from the application date and the proof sentences of the LinkedIn message, and the tailored resume PDF attached (the master PDF from `resumes/Master_Resume.pdf` can be ticked too). It is editable and leaves only with **Send email**, which goes out through the mailbox in `backend/.env` (`EMAIL_USER` / `EMAIL_APP_PASSWORD`, SMTP host derived from the IMAP host unless `EMAIL_SMTP_HOST` is set), after which the record shows "emailed". The same panel exists in the phone app.
