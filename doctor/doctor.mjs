#!/usr/bin/env node
/**
 * AutoApply Doctor: a separate process that watches the build, LinkedIn and Hirist logs, turns errors into
 * incidents, and fixes code bugs with a headless Claude Code run (your subscription login, never the API key).
 *
 *   node doctor/doctor.mjs            (scripts\start-all.ps1 starts it; page at http://localhost:3010)
 *
 * Guard rails: a grace period before acting (a human may already be fixing it), no fix while an implicated file
 * was edited in the last minutes, a backup of the implicated files with one-click Revert, a per-signature attempt
 * cap and an hourly cap, Claude restricted to reading/editing and running the TypeScript compiler, verification by
 * the compiler afterwards, and everything visible on the Doctor page. Nothing is committed.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const dataDir = path.join(here, 'data');
const backupsDir = path.join(dataDir, 'backups');
const storePath = path.join(dataDir, 'incidents.json');
fs.mkdirSync(backupsDir, { recursive: true });

const config = { ...JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8')) };
for (const k of ['gracePeriodSec', 'recentEditSkipSec', 'port']) if (process.env[`DOCTOR_${k.toUpperCase()}`]) config[k] = Number(process.env[`DOCTOR_${k.toUpperCase()}`]);
if (process.env.DOCTOR_AUTOFIX) config.autoFix = process.env.DOCTOR_AUTOFIX === '1';

const log = (m) => console.log(`[doctor] ${new Date().toLocaleTimeString()} ${m}`);
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const ignoreRes = config.ignore.map((s) => new RegExp(s, 'i'));
const observeRes = config.observeOnly.map((s) => new RegExp(s, 'i'));

// ------------------------------------------------------------------ incident store

/** @type {{incidents: any[], settings: {autoFix: boolean}, ignoredSignatures: string[]}} */
let store = { incidents: [], settings: { autoFix: config.autoFix }, ignoredSignatures: [] };
try {
  if (fs.existsSync(storePath)) store = { ...store, ...JSON.parse(fs.readFileSync(storePath, 'utf8')) };
} catch (e) {
  log(`store unreadable, starting fresh: ${e.message}`);
}
const save = () => {
  if (store.incidents.length > 300) store.incidents = store.incidents.slice(0, 300);
  fs.writeFileSync(storePath, JSON.stringify(store, null, 2));
};
const newId = () => createHash('sha1').update(`${Date.now()}${Math.random()}`).digest('hex').slice(0, 10);

// ------------------------------------------------------------------ log tailing (UTF-16 LE from PowerShell's Tee, or UTF-8)

class Tail {
  constructor(spec) {
    this.spec = spec;
    this.file = path.join(repo, spec.file);
    this.offset = -1;
    this.encoding = 'utf8';
    this.partial = '';
    this.block = null; // the error block being collected
    this.buildErrors = []; // build: errors of the compilation in progress
  }
  poll() {
    let st;
    try {
      st = fs.statSync(this.file);
    } catch {
      return;
    }
    if (this.offset < 0) {
      // Start at the end: history is not replayed. Sniff the encoding from the first bytes.
      const fd = fs.openSync(this.file, 'r');
      const head = Buffer.alloc(2);
      fs.readSync(fd, head, 0, 2, 0);
      this.encoding = head[0] === 0xff && head[1] === 0xfe ? 'utf16le' : 'utf8';
      this.offset = st.size - (this.encoding === 'utf16le' && st.size % 2 ? 1 : 0);
      if (this.spec.kind === 'build') {
        // Exception: a build that is broken right now is replayed, so the Doctor knows about it at start-up.
        const tailLen = Math.min(this.offset, 64 * 1024) - (this.encoding === 'utf16le' && Math.min(this.offset, 64 * 1024) % 2 ? 1 : 0);
        const buf = Buffer.alloc(tailLen);
        fs.readSync(fd, buf, 0, tailLen, this.offset - tailLen);
        const lines = buf.toString(this.encoding).split(/\r?\n/).map((l) => l.replace(ANSI, ''));
        const lastFound = lines.map((l, idx) => ({ l, idx })).filter((x) => /Found \d+ errors?\./.test(x.l)).pop();
        if (lastFound && !/Found 0 errors/.test(lastFound.l)) {
          const startIdx = lines.map((l, idx) => ({ l, idx })).filter((x) => x.idx < lastFound.idx && /Starting (incremental )?compilation/.test(x.l)).pop()?.idx ?? 0;
          for (const l of lines.slice(startIdx, lastFound.idx + 1)) this.buildLine(l);
        }
      }
      fs.closeSync(fd);
      return;
    }
    if (st.size < this.offset) {
      this.offset = 0; // truncated / rotated
      this.partial = '';
      // 2026-12-31: logs are rotated daily by scripts/log-pipe.mjs and the new file is UTF-8; sniff it again.
      this.encoding = 'utf8';
      try {
        const fd0 = fs.openSync(this.file, 'r');
        const h = Buffer.alloc(2);
        if (fs.readSync(fd0, h, 0, 2, 0) === 2 && h[0] === 0xff && h[1] === 0xfe) this.encoding = 'utf16le';
        fs.closeSync(fd0);
      } catch {
        /* keep utf8 */
      }
    }
    if (st.size === this.offset) return;
    let len = st.size - this.offset;
    if (this.encoding === 'utf16le' && len % 2) len -= 1; // never split a code unit
    if (len <= 0) return;
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(this.file, 'r');
    fs.readSync(fd, buf, 0, len, this.offset);
    fs.closeSync(fd);
    this.offset += len;
    const text = this.partial + buf.toString(this.encoding);
    const lines = text.split(/\r?\n/);
    this.partial = lines.pop() || '';
    for (const raw of lines) this.line(raw.replace(ANSI, '').replace(/^﻿/, ''));
  }
  line(l) {
    if (this.spec.kind === 'build') return this.buildLine(l);
    return this.runtimeLine(l);
  }
  // --- build.log: "src/x.ts:12:5 - error TS2304: Cannot find name 'y'." ... "Found N errors. Watching for file changes."
  buildLine(l) {
    const m = l.match(/^(.+?\.tsx?)[:(](\d+)[:,](\d+)\)?\s*[-:]?\s*error\s+(TS\d+):\s*(.*)$/);
    if (m) {
      // The build watcher runs inside backend/, so its paths are relative to that folder.
      const rel = m[1].trim().replace(/\\/g, '/');
      const file = /^(backend|frontend|android)\//.test(rel) ? rel : `backend/${rel}`;
      this.buildErrors.push({ file, line: Number(m[2]), code: m[4], message: m[5].trim(), excerpt: [l] });
      return;
    }
    const last = this.buildErrors[this.buildErrors.length - 1];
    const done = l.match(/Found (\d+) errors?\./);
    if (done) {
      const n = Number(done[1]);
      lastBuild = { errors: n, at: Date.now() };
      if (n === 0) onBuildClean();
      else {
        const errs = this.buildErrors.splice(0);
        for (const e of errs) raise({ source: this.spec.name, category: 'build', title: `${e.code} in ${e.file}:${e.line}`, message: e.message, files: [e.file], excerpt: e.excerpt.join('\n') });
      }
      this.buildErrors = [];
      return;
    }
    if (last && l.trim() && !/File change detected|Starting (incremental )?compilation/.test(l) && last.excerpt.length < 12) last.excerpt.push(l);
  }
  // --- backend/hirist logs: Nest ERROR lines, bare "Error: ..." with stack frames, runner exit lines
  runtimeLine(l) {
    const nest = l.match(/^\[Nest\]\s+\d+\s+-\s+(.+?)\s+(ERROR|WARN)\s+\[([^\]]+)\]\s+(.*)$/);
    const bare = !nest && l.match(/^(?:\s*)((?:[A-Za-z]*Error|QueryFailedError|UnhandledPromiseRejection|Unhandled rejection|Uncaught exception)[:\s].*)$/);
    const runner = l.match(/^\[(linkedin|hirist|all)\]\s+[\d:apm\s]+process exited \((-?\d+)\)/);
    const frame = /^\s+at\s/.test(l) || /^\s{4,}\S/.test(l);
    if (runner) {
      this.flush();
      if (runner[2] !== '0' && runner[2] !== '4294967295' && runner[2] !== '-1' && runner[2] !== '1') raise({ source: this.spec.name, category: 'crash', title: `${runner[1]} process exited with code ${runner[2]}`, message: l, files: [], excerpt: this.recent.join('\n') });
      return;
    }
    if (nest && nest[2] === 'ERROR') {
      this.flush();
      this.block = { title: `${nest[3]}: ${nest[4].slice(0, 120)}`, message: nest[4], lines: [l], startedAt: Date.now() };
    } else if (bare && !this.block) {
      this.block = { title: bare[1].slice(0, 140), message: bare[1], lines: [l], startedAt: Date.now() };
    } else if (this.block) {
      if (frame || bare || l.trim() === '') {
        if (this.block.lines.length < 60) this.block.lines.push(l);
      } else this.flush();
    }
    this.recent = [...(this.recent || []).slice(-25), l];
    if (this.block && Date.now() - this.block.startedAt > 4000) this.flush();
  }
  flush() {
    const b = this.block;
    this.block = null;
    if (!b) return;
    const text = b.lines.join('\n');
    const frames = [...text.matchAll(/\((?:[A-Za-z]:)?[^()\n]*?[\\/](?:dist|src)[\\/]([^():\n]+?\.(?:js|ts))(?::(\d+))?/g)].map((m) => m[1].replace(/\\/g, '/'));
    const files = [...new Set(frames.map((f) => f.replace(/\.js$/, '.ts')))].slice(0, 4);
    raise({ source: this.spec.name, category: 'runtime', title: b.title, message: b.message, files: files.map((f) => `backend/src/${f}`), excerpt: text });
  }
}

const tails = config.logs.map((s) => new Tail(s));
/** The build watcher's latest verdict ("Found N errors" and when). */
let lastBuild = { errors: -1, at: 0 };

// ------------------------------------------------------------------ incidents

const normalize = (s) =>
  String(s)
    .replace(/0x[0-9a-f]+/gi, '0x')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, 'uuid')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
// Build errors are keyed by file and message; runtime errors by message and the top frame only (deeper frames vary).
const signatureOf = (i) => createHash('sha1').update(`${i.category}|${normalize(i.title)}|${i.category === 'build' ? (i.files || []).join(',') : i.files?.[0] || ''}`).digest('hex').slice(0, 12);

function raise(i) {
  const text = `${i.title} ${i.message} ${i.excerpt || ''}`;
  if (ignoreRes.some((r) => r.test(text))) return;
  if (/doctor[\\/]/.test(text)) return; // never operate on ourselves
  const signature = signatureOf(i);
  if (store.ignoredSignatures.includes(signature)) return;
  const observe = i.category === 'runtime' && observeRes.some((r) => r.test(text));
  // The same error again: count it on the existing incident. Only "resolved" and "reverted" incidents start afresh.
  const open = store.incidents.find((x) => x.signature === signature && ['new', 'waiting', 'fixing', 'fixed', 'observed', 'failed', 'ignored'].includes(x.status));
  if (open) {
    open.count += 1;
    open.lastSeenAt = new Date().toISOString();
    open.excerpt = i.excerpt || open.excerpt;
    if (open.status === 'fixed') {
      // It came back after a fix: the fix did not hold.
      open.status = store.settings.autoFix && !observe ? 'new' : 'failed';
      open.notes = `${open.notes || ''}\nRecurred at ${open.lastSeenAt} after the fix.`.trim();
      open.waitUntil = Date.now() + config.gracePeriodSec * 1000;
    }
    save();
    return;
  }
  const inc = {
    id: newId(),
    signature,
    source: i.source,
    category: i.category,
    fixable: !observe && (i.category === 'build' || i.category === 'crash' || i.category === 'runtime'),
    title: i.title.slice(0, 200),
    message: String(i.message || '').slice(0, 1000),
    files: i.files || [],
    excerpt: String(i.excerpt || '').slice(-6000),
    count: 1,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    status: observe ? 'observed' : 'new',
    attempts: 0,
    waitUntil: Date.now() + config.gracePeriodSec * 1000,
    notes: observe ? 'Looks like automation flakiness or an environment issue, not a code bug: recorded, not auto-fixed.' : '',
    fix: null,
    backup: null,
  };
  store.incidents.unshift(inc);
  save();
  log(`${inc.category} incident from ${inc.source}: ${inc.title}`);
  relay('doctor', `${inc.category === 'build' ? 'Build error' : 'Error'} seen in ${inc.source}: ${inc.title.slice(0, 120)}${inc.fixable && store.settings.autoFix ? ' (Doctor will try to fix it)' : ''}`);
}

function onBuildClean() {
  for (const inc of store.incidents) {
    if (inc.category !== 'build') continue;
    if (['new', 'waiting'].includes(inc.status)) {
      inc.status = 'resolved';
      inc.notes = 'The build went clean before Doctor acted (someone fixed it, or it was transient).';
    } else if (inc.status === 'fixed' && !inc.confirmedAt) {
      inc.confirmedAt = new Date().toISOString();
      inc.notes = `${inc.notes || ''}\nConfirmed: the build is clean after the fix.`.trim();
    }
  }
  save();
}

// ------------------------------------------------------------------ talking to the core (board engine log, spoken alert)

async function relay(stage, status) {
  try {
    await fetch(`${config.coreUrl}/events/relay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'hunt:status', args: [{ stage, status, timestamp: new Date().toLocaleTimeString() }] }), signal: AbortSignal.timeout(3000) });
  } catch {
    /* the core may be restarting; the Doctor page still shows everything */
  }
}
async function speak(text) {
  if (!config.speakOnFailure) return;
  try {
    await fetch(`${config.coreUrl}/alerts/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) });
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ the fix (headless Claude Code)

const fixesThisHour = () => store.incidents.filter((i) => i.fix?.startedAt && Date.now() - Date.parse(i.fix.startedAt) < 3600_000).length;
const recentlyEdited = (files) =>
  files.some((f) => {
    try {
      return Date.now() - fs.statSync(path.join(repo, f)).mtimeMs < config.recentEditSkipSec * 1000;
    } catch {
      return false;
    }
  });

let fixing = null;

function backupFiles(inc) {
  const dir = path.join(backupsDir, inc.id);
  fs.mkdirSync(dir, { recursive: true });
  const saved = [];
  for (const f of inc.files) {
    const abs = path.join(repo, f);
    if (!fs.existsSync(abs)) continue;
    const dest = path.join(dir, f.replace(/[\\/]/g, '__'));
    fs.copyFileSync(abs, dest);
    saved.push({ file: f, backup: path.relative(repo, dest).replace(/\\/g, '/') });
  }
  inc.backup = { at: new Date().toISOString(), files: saved };
}

function diffOf(inc) {
  const out = [];
  for (const b of inc.backup?.files || []) {
    const before = fs.existsSync(path.join(repo, b.backup)) ? fs.readFileSync(path.join(repo, b.backup), 'utf8').split(/\r?\n/) : [];
    const after = fs.existsSync(path.join(repo, b.file)) ? fs.readFileSync(path.join(repo, b.file), 'utf8').split(/\r?\n/) : [];
    if (before.length > 4000 || after.length > 4000) {
      out.push(`--- ${b.file}: too large to diff here`);
      continue;
    }
    // Longest common subsequence line diff.
    const n = before.length;
    const m = after.length;
    const dp = new Uint16Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i * (m + 1) + j] = before[i] === after[j] ? dp[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
    const lines = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (before[i] === after[j]) {
        lines.push({ t: ' ', s: before[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) lines.push({ t: '-', s: before[i++] });
      else lines.push({ t: '+', s: after[j++] });
    }
    while (i < n) lines.push({ t: '-', s: before[i++] });
    while (j < m) lines.push({ t: '+', s: after[j++] });
    const changed = lines.some((l) => l.t !== ' ');
    if (!changed) continue;
    out.push(`--- ${b.file}`);
    lines.forEach((l, idx) => {
      if (l.t !== ' ') {
        for (let k = Math.max(0, idx - 2); k < idx; k++) if (lines[k].t === ' ' && !lines[k].shown) {
          lines[k].shown = true;
          out.push(`  ${lines[k].s}`);
        }
        out.push(`${l.t} ${l.s}`);
        for (let k = idx + 1; k < Math.min(lines.length, idx + 3); k++) if (lines[k].t === ' ' && !lines[k].shown) {
          lines[k].shown = true;
          out.push(`  ${lines[k].s}`);
        }
      }
    });
  }
  return out.join('\n');
}

function buildPrompt(inc) {
  const where = inc.files.length ? `Files implicated: ${inc.files.join(', ')}` : 'No file could be read from the error; find it from the stack and the message.';
  return `You are the AutoApply "Doctor": fix ONE error that just appeared in the running system. Repository root: ${repo}
Layout: backend/ is a NestJS app (TypeScript, src/), run as two processes from one codebase (backend/src/common/role.ts); frontend/ is React + Vite; android/ is Expo. Build errors come from "nest build --watch" over backend/src.

ERROR (${inc.category}, seen in the ${inc.source} log, ${inc.count} time(s)):
${inc.title}
${inc.message}

${where}

Log excerpt:
\`\`\`
${inc.excerpt.slice(-5000)}
\`\`\`

Rules:
1. Make the smallest correct change that fixes this error. Do not refactor, rename, reformat or touch unrelated files. Keep the existing style.
2. Never add dependencies, never run git, never delete files, never change settings.json, .env or anything under data/, logs/, doctor/.
3. Verify with the TypeScript compiler before you finish, with exactly this command (it is the one you are allowed to run): cd backend && npx tsc --noEmit -p tsconfig.json   (use "cd frontend" or "cd android" instead when you changed files there). Fix what it reports. Other shell commands are not available to you.
4. If the error is NOT a code bug (a service that is down, a port in use, a login that expired, a browser automation timeout, a transient network error), change nothing and say so.
5. Other people may be editing this repository right now: if the implicated file looks mid-edit (half-written code, obvious work in progress), do not fight it; report "could-not-fix" with the reason.
Finish your reply with exactly two lines:
RESULT: fixed | not-a-code-bug | could-not-fix
FILES CHANGED: <comma-separated paths, or none>`;
}

function runClaude(prompt, cwd, timeoutMs, extraArgs = []) {
  return new Promise((resolve) => {
    const args = ['-p', '--output-format', 'json', '--permission-mode', 'acceptEdits', '--model', config.model, '--max-turns', String(config.maxTurns), '--allowedTools', 'Read', 'Grep', 'Glob', 'Edit', 'Write', 'MultiEdit', 'Bash(npx tsc:*)', 'Bash(cd:*)', ...extraArgs];
    const env = { ...process.env };
    delete env.CLAUDECODE;
    delete env.CLAUDE_CODE_ENTRYPOINT;
    const child = spawn(process.platform === 'win32' ? 'claude.cmd' : 'claude', args, { cwd, env, shell: process.platform === 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => resolve({ ok: false, error: e.message, out, err }));
    child.on('close', (code) => {
      clearTimeout(timer);
      let json = null;
      for (const candidate of [out.trim(), out.trim().split('\n').pop() || '', out.slice(out.indexOf('{'))]) {
        try {
          json = JSON.parse(candidate || 'null');
          if (json && typeof json === 'object') break;
        } catch {
          json = null;
        }
      }
      resolve({ ok: code === 0 && json && !json.is_error, code, json, out, err });
    });
    child.stdin.end(prompt);
  });
}

function tsc(dir) {
  return new Promise((resolve) => {
    const child = spawn('npx', ['tsc', '--noEmit', '-p', 'tsconfig.json'], { cwd: path.join(repo, dir), shell: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ ok: code === 0, out: out.trim().split('\n').filter((l) => /error TS/.test(l)).slice(0, 10).join('\n') }));
  });
}

async function fix(inc, why = 'auto') {
  if (fixing) return;
  fixing = inc.id;
  inc.status = 'fixing';
  inc.attempts += 1;
  inc.fix = { startedAt: new Date().toISOString(), why, result: '', files: [], turns: 0, durationMs: 0 };
  save();
  log(`fixing ${inc.id} (${why}, attempt ${inc.attempts}): ${inc.title}`);
  relay('doctor', `Doctor is asking Claude to fix: ${inc.title.slice(0, 100)}`);
  try {
    backupFiles(inc);
    let r = await runClaude(buildPrompt(inc), repo, config.claudeTimeoutMinutes * 60_000);
    if (!r.ok && /unknown option/i.test(r.err || '')) r = await runClaude(buildPrompt(inc), repo, config.claudeTimeoutMinutes * 60_000, []);
    const text = r.json?.result || r.out || r.err || r.error || '';
    const verdict = (text.match(/RESULT:\s*([a-z-]+)/i)?.[1] || (r.ok ? 'unknown' : 'error')).toLowerCase();
    const changed = (text.match(/FILES CHANGED:\s*(.+)/i)?.[1] || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== 'none');
    inc.fix.result = text.slice(-4000);
    inc.fix.files = changed;
    inc.fix.turns = r.json?.num_turns || 0;
    inc.fix.durationMs = r.json?.duration_ms || 0;
    inc.fix.costUsd = r.json?.total_cost_usd;
    inc.fix.sessionId = r.json?.session_id;
    inc.fix.diff = diffOf(inc);
    if (!r.ok) {
      inc.status = inc.attempts >= config.maxAttemptsPerSignature ? 'failed' : 'new';
      inc.waitUntil = Date.now() + 5 * 60_000;
      inc.notes = `Claude run failed (${r.error || `exit ${r.code}`}): ${(r.err || '').slice(0, 300)}`;
    } else if (verdict === 'not-a-code-bug') {
      inc.status = 'observed';
      inc.notes = 'Claude judged this is not a code bug; see the result.';
    } else if (verdict === 'fixed') {
      const dirs = new Set(['backend', ...changed.map((f) => f.split('/')[0]).filter((d) => ['frontend', 'android'].includes(d))]);
      const checks = [];
      for (const d of dirs) checks.push({ d, ...(await tsc(d)) });
      const bad = checks.filter((c) => !c.ok);
      if (bad.length) {
        inc.status = inc.attempts >= config.maxAttemptsPerSignature ? 'failed' : 'new';
        inc.waitUntil = Date.now() + 3 * 60_000;
        inc.notes = `Claude reported fixed but the compiler still complains in ${bad.map((b) => b.d).join(', ')}:\n${bad.map((b) => b.out).join('\n')}`;
      } else {
        inc.status = 'fixed';
        inc.fixedAt = new Date().toISOString();
        inc.notes = inc.category === 'build' ? 'Compiler clean after the fix; waiting for the build watcher to confirm.' : `Compiler clean after the fix; confirmed if it does not recur within ${config.recurrenceWindowMinutes} min.`;
        if (inc.category === 'build') {
          // The build watcher usually recompiles while Claude is still finishing: accept a clean build since the fix began.
          const fixStart = Date.parse(inc.fix.startedAt);
          for (let i = 0; i < 20 && !(lastBuild.at > fixStart && lastBuild.errors === 0); i++) {
            await new Promise((r) => setTimeout(r, 3000));
            for (const t of tails) if (t.spec.kind === 'build') t.poll();
          }
          if (lastBuild.at > fixStart && lastBuild.errors === 0) {
            inc.confirmedAt = new Date().toISOString();
            inc.notes = 'Fixed and confirmed: the build watcher reports 0 errors after the fix.';
          }
        }
      }
    } else {
      inc.status = inc.attempts >= config.maxAttemptsPerSignature ? 'failed' : 'new';
      inc.waitUntil = Date.now() + 10 * 60_000;
      inc.notes = `Claude could not fix it (${verdict}).`;
    }
  } catch (e) {
    inc.status = 'failed';
    inc.notes = `Doctor error: ${e.message}`;
  } finally {
    fixing = null;
    inc.fix.endedAt = new Date().toISOString();
    save();
    log(`${inc.id} -> ${inc.status}${inc.fix.files.length ? ` (${inc.fix.files.join(', ')})` : ''}`);
    relay('doctor', `Doctor: ${inc.title.slice(0, 80)} -> ${inc.status}${inc.fix.files.length ? `; changed ${inc.fix.files.join(', ')}` : ''}`);
    if (inc.status === 'failed') speak(`AutoApply doctor could not fix an error in ${inc.source}: ${inc.title.slice(0, 80)}. Please look at the Doctor page.`);
  }
}

function tick() {
  for (const t of tails) {
    try {
      t.poll();
    } catch (e) {
      log(`tail ${t.spec.name}: ${e.message}`);
    }
  }
  // Runtime incidents marked fixed are confirmed once they stay away for the recurrence window.
  for (const inc of store.incidents) {
    if (inc.status === 'fixed' && !inc.confirmedAt && inc.category !== 'build' && Date.now() - Date.parse(inc.fixedAt) > config.recurrenceWindowMinutes * 60_000) {
      inc.confirmedAt = new Date().toISOString();
      inc.notes = `${inc.notes || ''}\nConfirmed: no recurrence within ${config.recurrenceWindowMinutes} min.`.trim();
      save();
    }
  }
  if (fixing || !store.settings.autoFix) return;
  // Build errors first (they block every rebuild), then the oldest open incident.
  const next = store.incidents
    .filter((i) => i.fixable && (i.status === 'new' || i.status === 'waiting') && i.attempts < config.maxAttemptsPerSignature)
    .sort((a, b) => (a.category === 'build' ? 0 : 1) - (b.category === 'build' ? 0 : 1) || a.firstSeenAt.localeCompare(b.firstSeenAt))[0];
  if (!next) return;
  if (Date.now() < next.waitUntil) {
    if (next.status !== 'waiting') {
      next.status = 'waiting';
      save();
    }
    return;
  }
  if (next.status === 'waiting') next.status = 'new';
  if (recentlyEdited(next.files)) {
    next.waitUntil = Date.now() + 60_000;
    next.notes = 'An implicated file was edited in the last minutes (someone is on it); checking again in a minute.';
    save();
    return;
  }
  if (fixesThisHour() >= config.maxFixesPerHour) {
    next.waitUntil = Date.now() + 10 * 60_000;
    next.notes = `Hourly cap of ${config.maxFixesPerHour} fixes reached; retrying later.`;
    save();
    return;
  }
  fix(next).catch((e) => log(`fix crashed: ${e.message}`));
}
setInterval(tick, 1500);

// ------------------------------------------------------------------ the Doctor page + JSON API

const page = fs.readFileSync(path.join(here, 'page.html'), 'utf8');
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const readBody = (req) =>
  new Promise((resolve) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => {
      try {
        resolve(s ? JSON.parse(s) : {});
      } catch {
        resolve({});
      }
    });
  });

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(page);
    }
    if (p === '/api/state') return json(res, 200, { settings: store.settings, config: { model: config.model, gracePeriodSec: config.gracePeriodSec, maxFixesPerHour: config.maxFixesPerHour, maxAttemptsPerSignature: config.maxAttemptsPerSignature }, fixing, fixesThisHour: fixesThisHour(), logs: tails.map((t) => ({ name: t.spec.name, file: t.spec.file, offset: t.offset, encoding: t.encoding })), ignoredSignatures: store.ignoredSignatures, incidents: store.incidents.slice(0, 100) });
    if (p === '/api/settings' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.autoFix === 'boolean') store.settings.autoFix = b.autoFix;
      save();
      return json(res, 200, store.settings);
    }
    const m = p.match(/^\/api\/incidents\/([a-z0-9]+)\/(retry|ignore|resolve|revert|reopen)$/);
    if (m && req.method === 'POST') {
      const inc = store.incidents.find((i) => i.id === m[1]);
      if (!inc) return json(res, 404, { message: 'No such incident' });
      if (m[2] === 'retry') {
        if (fixing) return json(res, 409, { message: `Already fixing ${fixing}` });
        inc.status = 'new';
        inc.waitUntil = 0;
        save();
        fix(inc, 'manual').catch(() => undefined);
        return json(res, 200, { ok: true });
      }
      if (m[2] === 'ignore') {
        if (!store.ignoredSignatures.includes(inc.signature)) store.ignoredSignatures.push(inc.signature);
        inc.status = 'ignored';
        save();
        return json(res, 200, { ok: true });
      }
      if (m[2] === 'resolve') {
        inc.status = 'resolved';
        save();
        return json(res, 200, { ok: true });
      }
      if (m[2] === 'reopen') {
        store.ignoredSignatures = store.ignoredSignatures.filter((s) => s !== inc.signature);
        inc.status = 'new';
        inc.waitUntil = 0;
        save();
        return json(res, 200, { ok: true });
      }
      if (m[2] === 'revert') {
        let n = 0;
        for (const b of inc.backup?.files || []) {
          const src = path.join(repo, b.backup);
          if (fs.existsSync(src)) {
            fs.copyFileSync(src, path.join(repo, b.file));
            n++;
          }
        }
        inc.status = 'reverted';
        inc.notes = `${inc.notes || ''}\nReverted ${n} file(s) to the backup taken before the fix.`.trim();
        save();
        return json(res, 200, { ok: true, reverted: n });
      }
    }
    json(res, 404, { message: 'Not found' });
  })
  .listen(config.port, '0.0.0.0', () => log(`Doctor page at http://localhost:${config.port} (auto-fix ${store.settings.autoFix ? 'on' : 'off'}, model ${config.model}); watching ${tails.map((t) => t.spec.file).join(', ')}`));

process.on('uncaughtException', (e) => log(`uncaught: ${e.stack || e}`));
process.on('unhandledRejection', (e) => log(`unhandled: ${e?.stack || e}`));
