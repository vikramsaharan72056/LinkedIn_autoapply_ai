#!/usr/bin/env node
/**
 * Runs backend/dist/main.js as one AutoApply role and restarts it only when a compiled file it depends on really
 * changes (content hash, not timestamp). `nest build --watch` keeps dist/ fresh for every role at once, so:
 *   npm run start:linkedin   -> node scripts/role-runner.mjs --role linkedin --port 3000 --watch dist --ignore dist/modules/hirist
 *   npm run start:hirist     -> node scripts/role-runner.mjs --role hirist --port 3002 --watch dist/modules/hirist,dist/modules/settings,...
 * A change under dist/modules/hirist restarts the Hirist worker only; a LinkedIn change restarts the LinkedIn/core
 * process only; shared code (settings, answers, gateways, database, common, app.module, main) restarts both.
 *
 * Options: --role all|linkedin|hirist  --port N  --watch a,b,c (dist-relative files or folders)  --ignore a,b
 *          --env K=V,K2=V2 (extra environment for the child)  --delay ms (debounce, default 1200)
 *          --max-defer-min N (longest a restart waits for the process to go idle, default 480)
 *
 * Safe deploys (owner 2026-12-30: "when you are running one thing and another thing is stopping, it's a problem"):
 * a code change does not restart a process that is busy (GET /session/busy: a session or an application running).
 * The restart waits, checked every 30 s, and happens as soon as the process is idle. backend/restart-now.flag forces it.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const role = opt('role', 'all');
const port = opt('port', role === 'hirist' ? '3002' : '3000');
const list = (s) => String(s || '').split(',').map((x) => x.trim().replace(/\\/g, '/').replace(/\/$/, '')).filter(Boolean);
const watch = list(opt('watch', 'dist'));
const ignore = list(opt('ignore', ''));
const delay = parseInt(opt('delay', '1200'), 10) || 1200;
const maxDeferMin = parseInt(opt('max-defer-min', '480'), 10) || 480;
const extraEnv = {};
for (const kv of list(opt('env', ''))) {
  const eq = kv.indexOf('=');
  if (eq > 0) extraEnv[kv.slice(0, eq)] = kv.slice(eq + 1);
}

const root = process.cwd();
const distDir = path.join(root, 'dist');
const main = path.join(distDir, 'main.js');
const rel = (f) => path.relative(root, f).replace(/\\/g, '/');
const under = (r, base) => r === base || r.startsWith(`${base}/`);
const isWatched = (f) => {
  const r = rel(f);
  if (!r.endsWith('.js')) return false;
  if (ignore.some((i) => under(r, i))) return false;
  return watch.some((w) => under(r, w));
};
const hashOf = (f) => {
  try {
    return createHash('sha1').update(fs.readFileSync(f)).digest('hex');
  } catch {
    return null;
  }
};
const log = (m) => console.log(`[${role}] ${new Date().toLocaleTimeString()} ${m}`);
const forceFlag = path.join(root, 'restart-now.flag');

/** What a restart would interrupt now (null = idle, or the process cannot say). */
async function busyNow() {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/session/busy`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.busy ? (j.reasons || []).join(', ') || 'busy' : null;
  } catch {
    return null;
  }
}

let deferredSince = 0;
let deferredReason = '';
async function requestRestart(reason) {
  if (!child) return start();
  const forced = fs.existsSync(forceFlag);
  const overdue = deferredSince && Date.now() - deferredSince > maxDeferMin * 60_000;
  const busy = forced || overdue ? null : await busyNow();
  if (busy) {
    if (!deferredSince) {
      deferredSince = Date.now();
      log(`new code is ready (${reason}); holding the restart while ${busy}. It restarts as soon as that finishes.`);
    }
    deferredReason = reason;
    return;
  }
  if (forced) {
    fs.rmSync(forceFlag, { force: true });
    log('restart-now.flag found: restarting now');
  } else if (overdue) log(`restart held for ${maxDeferMin} min; restarting anyway`);
  else if (deferredSince) log('process is idle now: restarting with the new code');
  deferredSince = 0;
  deferredReason = '';
  restart(reason);
}
setInterval(() => {
  if (deferredReason || fs.existsSync(forceFlag)) requestRestart(deferredReason || 'restart-now.flag');
}, 30_000);

const hashes = new Map();
let child = null;
let timer = null;
let restarting = false;
let pendingReason = '';

let crashes = 0;
let retryTimer = null;

/** Whatever still listens on our port is a previous instance of this role (ours to kill), or the start would fail with EADDRINUSE. */
function freePort() {
  if (process.platform !== 'win32') return;
  try {
    const out = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true });
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
      if (m && m[1] === String(port) && Number(m[2]) !== process.pid && Number(m[2]) > 0) pids.add(m[2]);
    }
    for (const pid of pids) {
      log(`port ${port} is still held by pid ${pid} (a previous instance); killing it`);
      try {
        execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* netstat unavailable: the start will tell us */
  }
}

function start() {
  if (!fs.existsSync(main)) {
    log('dist/main.js is missing (the build watcher is rebuilding); starting when it is back');
    scheduleRetry(3000);
    return;
  }
  freePort();
  child = spawn(process.execPath, [main], { stdio: 'inherit', env: { ...process.env, ...extraEnv, AUTOAPPLY_ROLE: role, PORT: port } });
  const c = child;
  const startedAt = Date.now();
  c.on('exit', (code) => {
    if (c !== child) return;
    child = null;
    if (code === 0) {
      log('process exited cleanly; it restarts on the next change');
      return;
    }
    // A crash (database not ready yet, the other process still syncing the schema, a port in use): retry with
    // a growing pause; a process that ran for a while before dying starts the count again.
    crashes = Date.now() - startedAt > 60_000 ? 1 : crashes + 1;
    const wait = Math.min(60_000, 5000 * crashes);
    log(`process exited (${code}); retrying in ${Math.round(wait / 1000)} s`);
    scheduleRetry(wait);
  });
  log(`started dist/main.js as role "${role}" on port ${port}`);
}

function scheduleRetry(ms) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (!child && !restarting) start();
  }, ms);
}

function stop() {
  return new Promise((resolve) => {
    const c = child;
    child = null;
    if (!c || c.exitCode !== null) return resolve();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    c.once('exit', finish);
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } catch (e) {
        log(`taskkill for pid ${c.pid} failed (${e.message.split('\n')[0]}); the port is freed before the next start instead`);
      }
    } else c.kill('SIGTERM');
    setTimeout(finish, 8000);
  });
}

async function restart(reason) {
  if (restarting) {
    pendingReason = reason;
    return;
  }
  restarting = true;
  try {
    log(`restarting: ${reason}`);
    await stop();
    start();
  } finally {
    restarting = false;
    if (pendingReason) {
      const again = pendingReason;
      pendingReason = '';
      setTimeout(() => restart(again), delay);
    }
  }
}

function onChange(file) {
  if (!isWatched(file)) return;
  const h = hashOf(file);
  if (h === null) return; // deleted (the build watcher clears dist/ before a rebuild): wait for the new file
  const same = hashes.get(file) === h;
  hashes.set(file, h);
  if (same && child) return; // rewritten with the same content while running: not a change
  // Either real new content, or the process is down (crash, or it was spawned while dist/ was being rebuilt):
  // a fresh file is the signal to (re)start it.
  clearTimeout(timer);
  // timer = setTimeout(() => (child ? restart(rel(file)) : start()), delay);
  timer = setTimeout(() => (child ? requestRestart(rel(file)) : start()), delay);
}

/** Wait until dist/main.js exists and the build has been quiet for a moment (the watcher clears dist/ first). */
async function waitForStableBuild() {
  for (;;) {
    while (!fs.existsSync(main)) {
      log('waiting for dist/main.js (is "npm run build:watch" running?)');
      await new Promise((r) => setTimeout(r, 3000));
    }
    const before = fs.statSync(main).mtimeMs;
    await new Promise((r) => setTimeout(r, 2500));
    if (fs.existsSync(main) && fs.statSync(main).mtimeMs === before) return;
  }
}

function prime(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) prime(f);
    else if (isWatched(f)) hashes.set(f, hashOf(f));
  }
}

await waitForStableBuild();
prime(distDir);
fs.watch(distDir, { recursive: true }, (_event, name) => {
  if (name) onChange(path.join(distDir, String(name)));
});
log(`watching ${watch.join(', ')}${ignore.length ? ` (ignoring ${ignore.join(', ')})` : ''}`);
start();

const shutdown = () => {
  stop().finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
