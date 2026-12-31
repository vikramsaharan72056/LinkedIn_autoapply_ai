// Claude Code hook (owner request 2026-12-28): tells the AutoApply backend when Claude Code on this PC is waiting
// for the owner, so the phone app can show it after 10 minutes without an answer (GET /phone/pending).
//   node claude-phone-hook.mjs waiting   <- PreToolUse AskUserQuestion, Notification
//   node claude-phone-hook.mjs active    <- PostToolUse (any tool), UserPromptSubmit
// Reads the hook JSON on stdin. Never fails the hook: every error is swallowed and it exits 0.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mode = process.argv[2] === 'waiting' ? 'waiting' : 'active';
const flag = path.join(os.tmpdir(), 'autoapply-claude-waiting.flag');

function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function messageOf(h) {
  const qs = h?.tool_input?.questions;
  if (Array.isArray(qs) && qs.length) {
    return qs
      .map((q) => `${q.question}${Array.isArray(q.options) ? ` [${q.options.map((o) => o.label).join(' / ')}]` : ''}`)
      .join(' | ');
  }
  return String(h?.message || 'Claude Code is waiting for you (a question or a permission prompt).');
}

async function post(body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 2500);
  try {
    await fetch('http://localhost:3000/phone/agent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
  } catch {
    // backend down: nothing to tell
  } finally {
    clearTimeout(t);
  }
}

const h = readStdin();
if (mode === 'waiting') {
  try {
    fs.writeFileSync(flag, new Date().toISOString());
  } catch {}
  await post({ state: 'waiting', message: messageOf(h).slice(0, 600) });
} else if (fs.existsSync(flag) || h?.hook_event_name === 'UserPromptSubmit') {
  // Only clear when something was waiting (keeps the per-tool hook to a file check).
  try {
    fs.rmSync(flag, { force: true });
  } catch {}
  await post({ state: 'active' });
}
process.exit(0);
