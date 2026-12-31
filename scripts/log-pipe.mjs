#!/usr/bin/env node
/**
 * Architecture review Phase 1 (2026-12-31): UTF-8 logs, rotated daily, 14 days kept.
 *
 * PowerShell 5.1's Tee-Object wrote the logs as UTF-16 (two bytes per character) and never rotated them
 * (backend.log reached 289 MB). This wrapper runs a command, shows its output in the window as before, and appends
 * it to a UTF-8 log that keeps its name (logs\backend.log), so the Doctor and other readers need no change. At the
 * first write of a new day the file is renamed to <name>-YYYY-MM-DD.log and a new one starts; rotated files older
 * than 14 days are deleted. A UTF-16 file left by Tee-Object is rotated away at start.
 *
 * Usage: node scripts/log-pipe.mjs <log file> [--keep-days 14] -- <command> [args...]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function dayOf(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function rotatedName(file, day) {
  const ext = path.extname(file);
  const base = file.slice(0, file.length - ext.length);
  return `${base}-${day}${ext || '.log'}`;
}

/** Rename the current log to its day's name (adding .1, .2 if that name is taken). */
export function rotate(file, day, suffix = '') {
  if (!fs.existsSync(file)) return null;
  let target = rotatedName(file, day).replace(/(\.[^.]+)$/, `${suffix}$1`);
  for (let i = 1; fs.existsSync(target); i++) target = rotatedName(file, day).replace(/(\.[^.]+)$/, `${suffix}.${i}$1`);
  fs.renameSync(file, target);
  return target;
}

/** Delete rotated copies of this log older than keepDays (by modification time). */
export function prune(file, keepDays, now = Date.now()) {
  const dir = path.dirname(file);
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const re = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{4}-\\d{2}-\\d{2}`);
  const removed = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!re.test(f)) continue;
    const p = path.join(dir, f);
    try {
      if (now - fs.statSync(p).mtimeMs > keepDays * 86_400_000) {
        fs.unlinkSync(p);
        removed.push(f);
      }
    } catch {
      /* in use or gone */
    }
  }
  return removed;
}

export function isUtf16(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(2);
    const n = fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    return n === 2 && head[0] === 0xff && head[1] === 0xfe;
  } catch {
    return false;
  }
}

export class RotatingLog {
  constructor(file, keepDays = 14) {
    this.file = path.resolve(file);
    this.keepDays = keepDays;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (fs.existsSync(this.file)) {
      const st = fs.statSync(this.file);
      if (isUtf16(this.file)) rotate(this.file, dayOf(st.mtime), '.utf16');
      else if (dayOf(st.mtime) !== dayOf(new Date())) rotate(this.file, dayOf(st.mtime));
    }
    prune(this.file, this.keepDays);
    this.day = dayOf(new Date());
    this.fd = fs.openSync(this.file, 'a');
  }

  write(chunk, now = new Date()) {
    const day = dayOf(now);
    if (day !== this.day) {
      fs.closeSync(this.fd);
      rotate(this.file, this.day);
      prune(this.file, this.keepDays, now.getTime());
      this.day = day;
      this.fd = fs.openSync(this.file, 'a');
    }
    fs.writeSync(this.fd, typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
  }

  close() {
    try {
      fs.closeSync(this.fd);
    } catch {
      /* already closed */
    }
  }
}

function main(argv) {
  const sep = argv.indexOf('--');
  if (sep < 1 || sep === argv.length - 1) {
    console.error('Usage: node scripts/log-pipe.mjs <log file> [--keep-days 14] -- <command> [args...]');
    process.exit(2);
  }
  const head = argv.slice(0, sep);
  const cmd = argv.slice(sep + 1);
  const keepAt = head.indexOf('--keep-days');
  const keepDays = keepAt >= 0 ? Number(head[keepAt + 1]) || 14 : 14;
  const log = new RotatingLog(head[0], keepDays);
  // shell: npm and npx are .cmd files on Windows.
  // One command string on Windows (npm is a .cmd file, so it needs the shell; passing args separately is deprecated).
  const env = { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? '1' };
  const quote = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  const child =
    process.platform === 'win32'
      ? spawn(cmd.map(quote).join(' '), { stdio: ['inherit', 'pipe', 'pipe'], shell: true, env })
      : spawn(cmd[0], cmd.slice(1), { stdio: ['inherit', 'pipe', 'pipe'], env });
  const pipe = (src, dst) =>
    src.on('data', (d) => {
      dst.write(d);
      try {
        log.write(d);
      } catch (err) {
        process.stderr.write(`[log-pipe] write failed: ${err.message}\n`);
      }
    });
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  const stop = () => child.kill();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.on('exit', (code) => {
    log.close();
    process.exit(code ?? 0);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) main(process.argv.slice(2));
