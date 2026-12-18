#!/usr/bin/env node
/**
 * AutoApply MCP server for Claude Desktop.
 *
 * Exposes the job-assessment workflow as MCP tools. It is a thin client of
 * the NestJS backend's REST API (default http://localhost:3000), so the
 * backend must be running. Configure in Claude Desktop:
 *
 * {
 *   "mcpServers": {
 *     "autoapply": {
 *       "command": "node",
 *       "args": ["D:\\Latest_Projects\\auto\\autoapply-ai\\backend\\mcp-server\\server.mjs"],
 *       "env": { "AUTOAPPLY_API": "http://localhost:3000" }
 *     }
 *   }
 * }
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API = (process.env.AUTOAPPLY_API || 'http://localhost:3000').replace(/\/$/, '');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One request to the AutoApply backend. The backend restarts whenever its source is edited (a few
 * seconds each time), so connection failures and 502/503 are retried for up to ~20 s before giving up
 * with a message that tells the model to wait and call again.
 */
async function api(method, path, body, { attempts = 6, timeoutMs = 90000 } = {}) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (i < attempts) {
        await sleep(i * 1500);
        continue;
      }
      throw new Error(`AutoApply backend not reachable at ${API} (${err.cause?.code || err.name || err.message}). It is probably restarting; wait 10 seconds and call the tool again.`);
    }
    clearTimeout(timer);
    if ((res.status === 502 || res.status === 503 || res.status === 504) && i < attempts) {
      await sleep(i * 1500);
      continue;
    }
    return await parse(res, method, path);
  }
  throw lastErr;
}

async function parse(res, method, path) {
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = data && typeof data === 'object' && data.message ? data.message : text;
    throw new Error(`${method} ${path} -> ${res.status}: ${Array.isArray(msg) ? msg.join('; ') : msg}`);
  }
  return data;
}

const text = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: `Error: ${err.message || err}` }] });

const server = new McpServer({ name: 'autoapply', version: '1.0.0' });

server.registerTool(
  'list_pending_jobs',
  {
    title: 'List jobs waiting for assessment',
    description:
      "Jobs the user scanned from LinkedIn and queued for assessment, in the order to work through them: the user's \"Assess first\" picks come first, then by pre-score. Returns id, title, company, location, pre-score and applicant count. Pass search to find a specific company or title when the queue is long (only the top 40 are shown otherwise). Call get_job for the full description.",
    inputSchema: {
      search: z.string().optional().describe('Only jobs whose title or company contains this text (case-insensitive), e.g. "ProductSquads"'),
      limit: z.number().int().min(1).max(100).optional().describe('How many to show (default 40)'),
    },
  },
  async ({ search, limit } = {}) => {
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      const all = await api('GET', `/assessment/pending${qs.toString() ? `?${qs}` : ''}`);
      // Compact, bounded output: one line per job (get_job has the full record). Big pretty-printed
      // lists were the one tool result most likely to be dropped by the client.
      const LIMIT = limit || 40;
      const jobs = all.slice(0, LIMIT);
      let postNote = '';
      try {
        const t = await api('GET', '/posts/today');
        if (!t.today || t.today.status === 'needs_rewrite') postNote = " Also: today's LinkedIn post is not written yet. Call get_post_brief, write it, and submit_post.";
      } catch {
        /* posts module optional */
      }
      if (!jobs.length) return text(`No jobs are queued${search ? ` matching "${search}"` : ''}.` + (postNote || (search ? '' : ' Ask the user to scan LinkedIn and queue jobs in the AutoApply web UI.')));
      const firstCount = all.filter((j) => j.assessPriority > 0).length;
      const header = `${all.length} job(s) queued for assessment${search ? ` matching "${search}"` : ''}${all.length > LIMIT ? `; showing the top ${LIMIT} (call list_pending_jobs again after submitting to see the rest, or pass search)` : ''}.${firstCount ? ` The ${firstCount} marked ASSESS FIRST are the user's picks: do them before the others.` : ''} One per line: id | pre-score | title @ company (location) | applicants | posted.`;
      const lines = jobs.map((j) => `${j.id} | ${j.preScore ?? '-'} | ${j.title} @ ${j.company} (${j.location || '-'}) | ${j.applicantsText || '-'} | ${j.postedText || '-'}${j.assessPriority > 0 ? ' | ASSESS FIRST' : ''}`);
      return text(`${header}\n${lines.join('\n')}${postNote}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'get_job',
  {
    title: 'Get a job with its full description',
    description: 'Full job record including the complete job description text.',
    inputSchema: { jobId: z.string().describe('Job id from list_pending_jobs') },
  },
  async ({ jobId }) => {
    try {
      const ctx = await api('GET', `/assessment/context/${jobId}`);
      return text(ctx.job);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'get_master_resume',
  {
    title: 'Get the master resume',
    description:
      "The candidate's master resume text (THE source of truth), plus any resume variants (AI, MERN, ...) to base the tailored resume on. The file changes often: call this again at the start of EVERY batch of assessments and never reuse a copy from earlier in the conversation. Employer names, titles, dates, locations and work mode must be copied exactly; submit_assessment rejects resumes that contradict the current master.",
    inputSchema: {},
  },
  async () => {
    try {
      const r = await api('GET', '/assessment/master-resume');
      const variants = Object.entries(r.variantTexts || {})
        .map(([name, t]) => `\n\n===== VARIANT: ${name} =====\n${t}`)
        .join('');
      return text(`===== MASTER RESUME (${r.source}) =====\n${r.text}${variants}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'get_answer_bank',
  {
    title: 'Get candidate profile and answer bank',
    description:
      'Structured candidate profile (contact, CTC, notice period, per-skill years, policies) and the bank of previously given screening answers. Use these verbatim for screeningAnswers.',
    inputSchema: {},
  },
  async () => {
    try {
      return text(await api('GET', '/assessment/profile'));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'get_assessment_context',
  {
    title: 'Get everything needed to assess one job',
    description:
      'One call that returns ONE job plus the master resume, variants, the measured RESUME DEPTH TARGETS and the LinkedIn profile wording to stay consistent with, profile, answer bank, the assessment instructions and the exact JSON schema to return via submit_assessment. For the queue, use get_assessment_batch instead: it sends the shared parts once for up to 10 jobs.',
    inputSchema: { jobId: z.string() },
  },
  async ({ jobId }) => {
    try {
      return text(await api('GET', `/assessment/context/${jobId}`));
    } catch (e) {
      return fail(e);
    }
  },
);

/** One assessment payload (shared by submit_assessment and submit_assessments). Nested objects stay passthrough so no field is stripped. */
const assessmentSchema = z
        .object({
          score: z.number().min(0).max(100),
          verdict: z.enum(['apply', 'maybe', 'skip']),
          summary: z.string().optional(),
          reasons: z.array(z.string()).optional(),
          matchedSkills: z.array(z.string()).optional(),
          gaps: z.array(z.string()).optional(),
          redFlags: z.array(z.string()).optional(),
          resumeVariant: z.string().optional(),
          resume: z.object({
            name: z.string(),
            headline: z.string().optional(),
            contact: z
              .object({
                email: z.string().optional(),
                phone: z.string().optional(),
                location: z.string().optional(),
                linkedin: z.string().optional(),
                github: z.string().optional(),
                portfolio: z.string().optional(),
              })
              .optional(),
            summary: z.string().optional(),
            skills: z.array(z.object({ category: z.string(), items: z.array(z.string()) })).optional(),
            experience: z
              .array(
                z.object({
                  company: z.string(),
                  role: z.string(),
                  location: z.string().optional(),
                  duration: z.string().optional(),
                  bullets: z.array(z.string()).optional(),
                }),
              )
              .optional(),
            projects: z
              .array(
                z
                  .object({
                    name: z.string(),
                    tech: z.array(z.string()).optional(),
                    url: z.string().optional(),
                    /** "Company/source · period" line under the project name, as in the master's KEY PROJECTS. */
                    context: z.string().optional(),
                    bullets: z.array(z.string()).optional(),
                  })
                  .passthrough(),
              )
              .optional(),
            education: z
              .array(z.object({ institution: z.string(), degree: z.string().optional(), year: z.string().optional() }))
              .optional(),
            certifications: z.array(z.string()).optional(),
          }).passthrough(),
          coverLetter: z.string().optional(),
          recruiterMessage: z.string().optional(),
          hrMessage: z.string().optional(),
          screeningAnswers: z
            .array(z.object({ question: z.string(), answer: z.string(), confidence: z.number().min(0).max(1).optional() }))
            .optional(),
        })
        .passthrough();

server.registerTool(
  'submit_assessment',
  {
    title: 'Submit the assessment and tailored materials',
    description:
      'Stores your assessment for a job. The app validates it, renders the tailored resume to PDF and prepares the Easy Apply answers. The payload must follow the schema from get_assessment_context (score, verdict, summary, reasons, matchedSkills, gaps, redFlags, resumeVariant, resume{...}, coverLetter, recruiterMessage, screeningAnswers[]). Never invent experience. The resume must keep the DEPTH OF THE MASTER (it is rejected otherwise, with the measured shortfall): every role with nearly all of its bullets as full 18-35 word sentences carrying the master stack names, numbers and scale (the per-role minimum is in the RESUME DEPTH TARGETS in the context), a 90-130 word summary, most skill groups and items, at least 4 of the 7 KEY PROJECTS each with context line (source · period), stack and 2-3 full bullets, all education; two pages like the master PDF. Tailor by rewording and reordering for the JD, never by shrinking; keep titles and dates consistent with the LinkedIn profile text in the context.',
    inputSchema: {
      jobId: z.string(),
      assessment: assessmentSchema,
    },
  },
  async ({ jobId, assessment }) => {
    try {
      const r = await api('POST', `/assessment/submit/${jobId}`, { assessment });
      return text(
        `Stored. Score ${r.score} (${r.verdict}). Tailored resume PDF: ${API}${r.resumePdf}. Application id: ${r.applicationId}. The user can now review and apply from the AutoApply UI.`,
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'get_assessment_batch',
  {
    title: 'Get the context for the next batch of queued jobs (preferred)',
    description:
      'The fast path through the queue: ONE call returns the shared context once (master resume, variants, profile, answer bank, instructions and the JSON schema) plus the next N queued jobs with their descriptions ("Assess first" picks first, then by pre-score). Assess every job in the batch against that shared context, store them with submit_assessments (a few at a time is fine), then call this again for the next batch until "remaining" is 0. Use get_assessment_context only when the user asks about a single job.',
    inputSchema: {
      limit: z.number().int().min(1).max(20).optional().describe('Jobs per batch (default 10)'),
      search: z.string().optional().describe('Only jobs whose title or company contains this text'),
      jdChars: z.number().int().min(1000).max(20000).optional().describe('Cap per job description (default 6000; call get_job for a truncated one)'),
    },
  },
  async ({ limit, search, jdChars } = {}) => {
    try {
      const qs = new URLSearchParams();
      if (limit) qs.set('limit', String(limit));
      if (search) qs.set('search', search);
      if (jdChars) qs.set('jdChars', String(jdChars));
      const r = await api('GET', `/assessment/batch-context?${qs}`);
      if (!r.jobs.length) return text(`No jobs are queued${search ? ` matching "${search}"` : ''}.`);
      const header = `${r.returned} of ${r.total} queued job(s) in this batch, ${r.remaining} more after it. "shared" applies to every job (read the master resume and instructions there once); "jobs" lists this batch. Assess each job, store the results with submit_assessments in groups of 2-5, then call get_assessment_batch again.`;
      return text(`${header}\n\n${JSON.stringify(r, null, 1)}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'submit_assessments',
  {
    title: 'Submit several assessments at once',
    description:
      'Stores assessments for several jobs of a batch in one call (1-10 items; same payload per item as submit_assessment, same completeness rules). Each item is validated and stored on its own, so one rejected resume does not block the others; failed items come back with the reason so they can be fixed and resubmitted. Submit in groups of 2-5 as you finish them rather than holding a whole batch.',
    inputSchema: { items: z.array(z.object({ jobId: z.string(), assessment: assessmentSchema })).min(1).max(10) },
  },
  async ({ items }) => {
    try {
      const r = await api('POST', '/assessment/submit-batch', { items }, { attempts: 1, timeoutMs: 300000 });
      const lines = r.results.map((x) => (x.ok ? `OK ${x.jobId} | ${x.score} (${x.verdict}) | ${x.title} @ ${x.company} | PDF ${API}${x.resumePdf}` : `FAILED ${x.jobId} | ${x.error}`));
      return text(`${r.stored} stored, ${r.failed} failed, ${r.remaining} still queued.\n${lines.join('\n')}${r.failed ? '\nFix the failed ones (the error says what is missing) and submit them again.' : ''}${r.remaining ? '\nCall get_assessment_batch for the next batch.' : ''}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'skip_job',
  {
    title: 'Skip a job',
    description: 'Remove a job from the assessment queue without assessing it (e.g. clearly irrelevant).',
    inputSchema: { jobId: z.string(), reason: z.string().optional() },
  },
  async ({ jobId, reason }) => {
    try {
      await api('POST', `/assessment/skip/${jobId}`);
      return text(`Skipped ${jobId}${reason ? `: ${reason}` : ''}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'list_applications',
  {
    title: 'List recent applications',
    description: 'Recent applications with status (assessed, applying, awaiting_confirmation, applied, failed...).',
    inputSchema: { limit: z.number().int().min(1).max(50).optional() },
  },
  async ({ limit }) => {
    try {
      const apps = await api('GET', `/applications/recent?limit=${limit || 10}`);
      return text(
        apps.map((a) => ({ id: a.id, status: a.status, company: a.job?.company, title: a.job?.title, notes: a.notes, appliedAt: a.appliedAt })),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'start_easy_apply',
  {
    title: 'Start Easy Apply for an application',
    description:
      "Fills the LinkedIn Easy Apply wizard in the user's Chrome for an assessed application. Pauses at the Review step for the user's confirmation in the web UI unless auto-submit is enabled.",
    inputSchema: { applicationId: z.string() },
  },
  async ({ applicationId }) => {
    try {
      return text(await api('POST', `/apply/${applicationId}/start`));
    } catch (e) {
      return fail(e);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);

server.registerTool(
  'get_post_brief',
  {
    title: "Brief for today's LinkedIn post",
    description:
      "Everything needed to write today's LinkedIn post for the user: the post type for today, voice.md (how they write), the master resume facts, topics, hashtags, the 21 hook formulas, recent posts to avoid repeating, and the rules. Write ONE post (900-1300 characters) in their voice from real facts only, then call submit_post.",
    inputSchema: {},
  },
  async () => {
    try {
      return text(await api('GET', '/posts/brief'));
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  'submit_post',
  {
    title: "Submit today's LinkedIn post draft",
    description:
      'Stores the draft. The app strips AI fingerprints (em dashes, stock words, invisible characters), scores it on a five-check humanizer panel and returns the report. Verdict FLAGGED => rewrite the flagged lines and submit again (max 3 attempts). Nothing is published until the user taps Approve on the board.',
    inputSchema: {
      text: z.string().describe('The full post text, paragraphs separated by blank lines, hashtags as the last line'),
      type: z.string().optional().describe('Proof | Opinion | Teach | Story | Offer'),
      hookId: z.number().optional().describe('Hook formula id from the brief'),
      hookName: z.string().optional(),
      firstComment: z.string().optional().describe('Optional link or note for the first comment (links never go in the body)'),
    },
  },
  async ({ text: body, type, hookId, hookName, firstComment }) => {
    try {
      const r = await api('POST', '/posts/submit', { text: body, type, hookId, hookName, firstComment });
      return text(`${r.advice}\n\nStatus: ${r.post.status}. Human score ${r.post.humanScore} (${r.post.verdict}).\n${r.panel}\nFlags: ${(r.post.flags || []).join(' | ') || 'none'}`);
    } catch (err) {
      return fail(err);
    }
  },
);

// ---------------------------------------------------------------- command system (natural-language control)

server.registerTool(
  'list_commands',
  {
    title: 'What AutoApply can be told to do',
    description:
      'The catalog of actions the AutoApply command system runs: scanning sources, listing and applying to jobs, autopilot and sessions, HR outreach, the daily post, profile edits. Each entry has example phrasings and parameter names. Use run_command with the user\'s own words, or run_action with an id and parameters.',
    inputSchema: {},
  },
  async () => {
    try {
      return text(await api('GET', '/commands/catalog'));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'run_command',
  {
    title: 'Run a natural-language command',
    description:
      "Pass the user's request in their own words (e.g. 'apply to jobs above 60', 'scan everything', 'send the HR message to Quik Hire'). Safe actions start at once and return a result or a running status. Outward actions (messages, connection requests, publishing a post, profile edits) are parked as PENDING and run only after the user confirms them on the AutoApply board; tell the user to confirm there. Returns the parsed intent and the command record.",
    inputSchema: { text: z.string().describe("The user's request, verbatim") },
  },
  async ({ text: t }) => {
    try {
      const r = await api('POST', '/commands/run', { text: t, source: 'mcp' });
      if (!r.record) return text({ understood: false, parsed: r.parsed, hint: 'Pick the closest action from list_commands and call run_action, or ask the user to rephrase.' });
      // Give a quick action a moment to finish so the result comes back inline.
      let rec = r.record;
      for (let i = 0; i < 8 && rec.status === 'running'; i++) {
        await new Promise((res) => setTimeout(res, 1000));
        const list = await api('GET', '/commands?limit=30');
        rec = list.find((x) => x.id === rec.id) || rec;
      }
      return text({ parsed: r.parsed, command: rec, note: rec.status === 'pending' ? 'Waiting for the user to confirm on the AutoApply board (Confirm button).' : rec.status === 'running' ? 'Still running; check get_command_status later.' : undefined });
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'run_action',
  {
    title: 'Run a catalog action by id',
    description: 'Run one action from list_commands with explicit parameters, e.g. { actionId: "apply.jobs", params: { minScore: 60, limit: 3 } }. Same confirmation rule as run_command for outward actions.',
    inputSchema: { actionId: z.string(), params: z.record(z.any()).optional() },
  },
  async ({ actionId, params }) => {
    try {
      return text(await api('POST', '/commands/action', { actionId, params: params || {}, source: 'mcp' }));
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  'get_command_status',
  {
    title: 'Recent commands and their results',
    description: 'The last commands with status (running, done, failed, pending, rejected) and result text.',
    inputSchema: { limit: z.number().optional() },
  },
  async ({ limit }) => {
    try {
      return text(await api('GET', `/commands?limit=${limit || 10}`));
    } catch (e) {
      return fail(e);
    }
  },
);

