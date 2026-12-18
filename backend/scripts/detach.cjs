#!/usr/bin/env node
/**
 * Start a long-running process outside the backend's process tree.
 *
 *   node scripts/detach.cjs <spec.json>   ->  prints the child's pid and exits
 *
 * spec.json: { file, args[], cwd, env{}, out, err }
 *
 * The role runner restarts the backend with `taskkill /T`, which kills every descendant, detached or
 * not. A child spawned by THIS script is orphaned the moment the script exits, so it no longer belongs
 * to the backend's tree and survives restarts. Used by JobSearchService for the headless Claude Code
 * runs of the ai-job-search framework (ten-minute runs that write their event stream to `out`).
 */
const fs = require('fs');
const { spawn } = require('child_process');

const specPath = process.argv[2];
if (!specPath) {
  process.stderr.write('usage: node detach.cjs <spec.json>\n');
  process.exit(2);
}
const spec = JSON.parse(fs.readFileSync(specPath, 'utf-8'));
const out = fs.openSync(spec.out, 'a');
const err = fs.openSync(spec.err, 'a');
const child = spawn(spec.file, spec.args || [], {
  cwd: spec.cwd || process.cwd(),
  env: { ...process.env, ...(spec.env || {}) },
  detached: true,
  windowsHide: true,
  stdio: ['ignore', out, err],
});
child.on('error', (e) => {
  process.stderr.write(`spawn failed: ${e.message}\n`);
  process.exit(1);
});
child.unref();
process.stdout.write(String(child.pid || 0));
// Give the OS a moment to register the child before the parent goes away.
setTimeout(() => process.exit(0), 150);
