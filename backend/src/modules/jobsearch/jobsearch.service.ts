import { Injectable, Logger, NotFoundException, BadRequestException, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { SettingsService } from '../settings/settings.service';
import { fitFromResult, isLatexBuildArtifact, matchTracker } from './tracker-join';
import { EventsGateway } from '../../gateways/events.gateway';

export type JobSearchCommand = 'scrape' | 'rank' | 'apply' | 'interview' | 'outcome' | 'upskill' | 'html-report' | 'custom';

export interface JobSearchRunLine {
  at: string;
  kind: 'text' | 'tool' | 'result' | 'error' | 'system';
  text: string;
}

export interface JobSearchRun {
  id: string;
  command: JobSearchCommand;
  args: string;
  prompt: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  startedAt: string;
  endedAt?: string;
  lines: JobSearchRunLine[];
  result?: string;
  turns?: number;
  costUsd?: number;
  error?: string;
  /** Detached Claude Code process and the file its event stream is written to (survives backend restarts). */
  pid?: number;
  outFile?: string;
}

export interface DrainStatus {
  running: boolean;
  phase: 'idle' | 'scrape' | 'rank' | 'apply' | 'done' | 'stopped' | 'failed';
  startedAt?: string;
  endedAt?: string;
  minScore: number;
  maxApply: number;
  queue: { url: string; title: string; company: string; score: number | null }[];
  done: { url: string; title: string; company: string; runId: string; fit?: string }[];
  failed: { url: string; title: string; company: string; error: string }[];
  currentRunId?: string;
  /** The job being drafted right now (for the all-boards drain card). */
  current?: { url: string; title: string; company: string; runId: string } | null;
  note?: string;
}

export interface JobSearchJob {
  key: string;
  title: string;
  company: string;
  url: string;
  portal?: string;
  location?: string;
  status?: string;
  score?: number | null;
  verdict?: string;
  strengths?: string[];
  gaps?: string[];
  deadline?: string | null;
  firstSeen?: string;
  tracker?: TrackerRow | null;
}

export interface TrackerRow {
  date: string;
  company: string;
  sector: string;
  role: string;
  role_type: string;
  channel: string;
  status: string;
  contact_person: string;
  fit_rating: string;
  notes: string;
  cv_file: string;
  cover_letter_file: string;
  source: string;
  deadline: string;
}

export interface JobSearchApplication {
  dir: string;
  company: string;
  role: string;
  /** source: where the file lives; /apply leaves the drafted CV and letter in cv/ and cover_letters/ until /outcome archives them. */
  files: { name: string; size: number; kind: 'pdf' | 'tex' | 'md' | 'other'; modifiedAt: string; source?: 'archive' | 'cv' | 'cover_letters' }[];
  outcome?: string;
  tracker?: TrackerRow | null;
}

const COMMANDS: Record<Exclude<JobSearchCommand, 'custom'>, { slash: string; maxTurns: number }> = {
  scrape: { slash: '/scrape', maxTurns: 80 },
  rank: { slash: '/rank', maxTurns: 80 },
  apply: { slash: '/apply', maxTurns: 150 },
  interview: { slash: '/interview', maxTurns: 60 },
  outcome: { slash: '/outcome', maxTurns: 40 },
  upskill: { slash: '/upskill', maxTurns: 60 },
  'html-report': { slash: '/html-report', maxTurns: 30 },
};

const NON_INTERACTIVE_NOTE =
  'This run is non-interactive, started from the AutoApply board. Never ask the user a question and never wait for input: pick the sensible default, state the choice in one line, and continue. When the workflow would stop for approval of a batch of changes, apply the conservative subset and list what you did and did not do.';

/**
 * The ai-job-search framework (vendored under <repo>/jobsearch, a Claude Code workspace) as a parallel
 * track: its slash commands run headless through the Claude Code CLI with the workspace's own tool
 * allow-list, their event stream shows on the board, and its tracker / scrape state / application
 * archives are read back for display. Nothing here touches the LinkedIn or Hirist pipelines.
 */
@Injectable()
export class JobSearchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobSearchService.name);
  private runs: JobSearchRun[] | null = null;
  private current: { run: JobSearchRun; pid: number; file: string; offset: number; partial: string; timer: NodeJS.Timeout | null; missing: number } | null = null;
  private drain: DrainStatus = { running: false, phase: 'idle', minScore: 0, maxApply: 0, queue: [], done: [], failed: [] };
  private drainStop = false;

  constructor(
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  // ------------------------------------------------------------------ paths / toolchain

  get dir(): string {
    const cfg = this.settingsService.getRaw().jobsearch;
    return path.resolve(cfg?.dir || path.join(process.cwd(), '..', 'jobsearch'));
  }

  private get runsPath(): string {
    return path.resolve(process.cwd(), 'data', 'jobsearch', 'runs.json');
  }

  private get drainPath(): string {
    return path.resolve(process.cwd(), 'data', 'jobsearch', 'drain.json');
  }

  private saveDrain(): void {
    try {
      fs.mkdirSync(path.dirname(this.drainPath), { recursive: true });
      fs.writeFileSync(this.drainPath, JSON.stringify(this.drain, null, 2), 'utf-8');
    } catch (err: any) {
      this.logger.warn(`Could not persist drain state: ${err.message}`);
    }
  }

  private loadDrain(): void {
    try {
      if (fs.existsSync(this.drainPath)) this.drain = { ...this.drain, ...JSON.parse(fs.readFileSync(this.drainPath, 'utf-8')) };
    } catch {
      /* fresh state */
    }
  }

  /** PATH for child processes: Bun and MiKTeX are per-user installs the service process may not see. */
  private childEnv(): NodeJS.ProcessEnv {
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const extra = [path.join(home, '.bun', 'bin'), path.join(local, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'), path.join(process.env.APPDATA || '', 'npm')];
    const sep = process.platform === 'win32' ? ';' : ':';
    return { ...process.env, PATH: [...extra, process.env.PATH || ''].filter(Boolean).join(sep), CLAUDE_CODE_NON_INTERACTIVE: '1' };
  }

  private which(cmd: string): string | null {
    const env = this.childEnv();
    const dirs = (env.PATH || '').split(process.platform === 'win32' ? ';' : ':');
    const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
    for (const d of dirs) for (const e of exts) {
      const p = path.join(d, cmd + e);
      if (d && fs.existsSync(p)) return p;
    }
    return null;
  }

  /** The Claude Code CLI entry: the npm package's cli.js run with node (no shell, so arguments are passed verbatim). */
  private claudeEntry(): { file: string; args: string[] } | null {
    const cfg = this.settingsService.getRaw().jobsearch;
    if (cfg?.claudePath && fs.existsSync(cfg.claudePath)) return cfg.claudePath.endsWith('.js') ? { file: process.execPath, args: [cfg.claudePath] } : { file: cfg.claudePath, args: [] };
    // npm global install: the .cmd shim calls bin/claude.exe (a native binary) on Windows; older builds ship cli.js.
    const pkg = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code');
    for (const exe of [path.join(pkg, 'bin', 'claude.exe'), path.join(pkg, 'bin', 'claude')]) if (fs.existsSync(exe)) return { file: exe, args: [] };
    for (const js of [path.join(pkg, 'cli.js'), path.join(pkg, 'cli-wrapper.cjs')]) if (fs.existsSync(js)) return { file: process.execPath, args: [js] };
    const onPath = this.which('claude');
    if (onPath && onPath.endsWith('.js')) return { file: process.execPath, args: [onPath] };
    if (onPath && !/\.(cmd|bat)$/i.test(onPath)) return { file: onPath, args: [] };
    return null;
  }

  private claudeVersion(): string | null {
    const entry = this.claudeEntry();
    if (!entry) return null;
    try {
      return execFileSync(entry.file, [...entry.args, '--version'], { env: this.childEnv(), timeout: 20000, windowsHide: true }).toString().trim().split('\n')[0];
    } catch {
      return null;
    }
  }

  /** The workspace's own pre-approved tools (its .claude/settings.json) plus the core file/search tools the commands rely on. */
  private allowedTools(): string[] {
    const base = ['Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Skill', 'TodoWrite'];
    let own: string[] = [];
    try {
      const s = JSON.parse(fs.readFileSync(path.join(this.dir, '.claude', 'settings.json'), 'utf-8'));
      own = (s?.permissions?.allow || []).filter((x: unknown) => typeof x === 'string');
    } catch {
      /* no settings file */
    }
    const extra = this.settingsService.getRaw().jobsearch?.extraAllowedTools || [];
    return [...new Set([...base, ...own, ...extra])];
  }

  async status(): Promise<Record<string, any>> {
    const cfg = this.settingsService.getRaw().jobsearch || ({} as any);
    const dir = this.dir;
    const dirOk = fs.existsSync(path.join(dir, '.claude', 'commands', 'apply.md'));
    let placeholders = 0;
    let version = '';
    try {
      const claudeMd = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf-8');
      placeholders = (claudeMd.match(/\[YOUR_[A-Z_]+\]/g) || []).length;
      version = (fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf-8').match(/## \[(\d+\.\d+\.\d+)\]/) || [])[1] || '';
    } catch {
      /* not personalised yet */
    }
    const tracker = dirOk ? this.tracker() : [];
    const finals = new Set(['hired', 'rejected', 'no_response', 'offer_declined', 'withdrawn']);
    const jobs = dirOk ? this.readSeenJobs() : [];
    return {
      enabled: cfg.enabled !== false,
      dir,
      dirOk,
      frameworkVersion: version,
      profileReady: dirOk && placeholders === 0,
      placeholdersLeft: placeholders,
      toolchain: { claude: this.claudeVersion(), bun: !!this.which('bun'), lualatex: !!this.which('lualatex'), xelatex: !!this.which('xelatex'), pdftotext: !!this.which('pdftotext'), python: !!(this.which('python') || this.which('python3')) },
      tracker: { rows: tracker.length, open: tracker.filter((r) => !finals.has(r.status)).length, drafted: tracker.filter((r) => r.status === 'drafted').length },
      seenJobs: jobs.length,
      scoredJobs: jobs.filter((j) => typeof j.score === 'number').length,
      running: this.current ? { id: this.current.run.id, command: this.current.run.command, args: this.current.run.args, startedAt: this.current.run.startedAt, lines: this.current.run.lines.length } : null,
      lastRun: this.loadRuns().filter((r) => r.status !== 'running').slice(-1)[0] ? this.summary(this.loadRuns().filter((r) => r.status !== 'running').slice(-1)[0]) : null,
    };
  }

  // ------------------------------------------------------------------ runs

  private loadRuns(): JobSearchRun[] {
    if (this.runs) return this.runs;
    try {
      this.runs = fs.existsSync(this.runsPath) ? JSON.parse(fs.readFileSync(this.runsPath, 'utf-8')) : [];
    } catch {
      this.runs = [];
    }
    return this.runs!;
  }

  /** After a restart: a run that was in flight keeps going in its detached process; follow its file again. */
  onModuleInit(): void {
    this.loadDrain();
    for (const r of this.loadRuns()) {
      if (r.status !== 'running') continue;
      if (r.outFile && fs.existsSync(r.outFile) && !this.current) {
        r.lines = r.lines.filter((l) => l.kind === 'system' && l.text.startsWith('Starting '));
        this.logger.log(`Re-attaching to Job Search run ${r.id} (${r.command} ${r.args})`);
        this.attach(r);
      } else {
        r.status = 'failed';
        r.error = 'Backend restarted before the run produced anything';
        r.endedAt = new Date().toISOString();
      }
    }
    this.saveRuns();
    // A drain interrupted by the restart continues where it was: the phases are idempotent (the
    // framework dedupes scrape/rank and matches tracker rows), the queue is stored.
    if (this.drain.running) {
      this.logger.log(`Resuming Job Search drain at phase ${this.drain.phase} (${this.drain.queue.length} queued)`);
      void this.runDrain(this.drain.phase !== 'scrape', this.drain.phase === 'apply', true);
    }
  }

  onModuleDestroy(): void {
    if (this.current?.timer) clearInterval(this.current.timer);
    this.saveRuns();
  }

  private saveRuns(): void {
    fs.mkdirSync(path.dirname(this.runsPath), { recursive: true });
    fs.writeFileSync(this.runsPath, JSON.stringify(this.loadRuns().slice(-40), null, 2), 'utf-8');
  }

  private summary(r: JobSearchRun) {
    return { id: r.id, command: r.command, args: r.args, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt, turns: r.turns, costUsd: r.costUsd, error: r.error, result: (r.result || '').slice(0, 400), lines: r.lines.length };
  }

  listRuns(): ReturnType<JobSearchService['summary']>[] {
    return this.loadRuns().slice().reverse().map((r) => this.summary(r));
  }

  getRun(id: string): JobSearchRun {
    const r = this.loadRuns().find((x) => x.id === id);
    if (!r) throw new NotFoundException(`Run ${id} not found`);
    return r;
  }

  private emit(run: JobSearchRun, line?: JobSearchRunLine) {
    this.eventsGateway.server?.emit('jobsearch:run', { id: run.id, command: run.command, status: run.status, line });
    if (line && (line.kind === 'result' || line.kind === 'error' || line.kind === 'system')) {
      this.eventsGateway.server?.emit('hunt:status', { stage: `jobsearch_${line.kind}`, status: `${run.command}: ${line.text.slice(0, 200)}`, timestamp: new Date().toLocaleTimeString() });
    }
  }

  private push(run: JobSearchRun, kind: JobSearchRunLine['kind'], text: string) {
    const line = { at: new Date().toISOString(), kind, text: text.slice(0, 2000) };
    run.lines.push(line);
    if (run.lines.length > 600) run.lines.splice(0, run.lines.length - 600);
    this.emit(run, line);
  }

  /**
   * Start a framework command headless; returns at once, the board follows the stream.
   * The Claude Code process is detached and writes its event stream to a file: a backend restart
   * (watch mode rebuilds on every source change) does not end a ten-minute run; the service
   * re-attaches to the file on start-up and the run finishes normally.
   */
  start(command: JobSearchCommand, args = '', custom?: string): JobSearchRun {
    if (this.current) throw new BadRequestException(`A Job Search run is already in progress (${this.current.run.command} ${this.current.run.args}). Stop it or wait.`);
    const cfg = this.settingsService.getRaw().jobsearch || ({} as any);
    if (!fs.existsSync(path.join(this.dir, '.claude', 'commands'))) throw new BadRequestException(`Framework not found at ${this.dir}`);
    const entry = this.claudeEntry();
    if (!entry) throw new BadRequestException('Claude Code CLI not found (install @anthropic-ai/claude-code or set jobsearch.claudePath in Settings)');
    let prompt: string;
    let maxTurns: number;
    if (command === 'custom') {
      if (!custom?.trim()) throw new BadRequestException('Empty prompt');
      prompt = custom.trim();
      maxTurns = cfg.maxTurns || 60;
    } else {
      const spec = COMMANDS[command];
      prompt = `${spec.slash}${args.trim() ? ` ${args.trim()}` : ''}`;
      maxTurns = Math.max(spec.maxTurns, cfg.maxTurns || 0);
    }
    const run: JobSearchRun = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, command, args: args.trim(), prompt, status: 'running', startedAt: new Date().toISOString(), lines: [] };
    const outDir = path.resolve(process.cwd(), 'data', 'jobsearch', 'runs');
    fs.mkdirSync(outDir, { recursive: true });
    run.outFile = path.join(outDir, `${run.id}.jsonl`);
    const cliArgs = [...entry.args, '-p', prompt, '--output-format', 'stream-json', '--verbose', '--max-turns', String(maxTurns), '--allowedTools', ...this.allowedTools(), '--append-system-prompt', NON_INTERACTIVE_NOTE];
    if (cfg.model) cliArgs.push('--model', cfg.model);
    this.push(run, 'system', `Starting ${prompt} in ${this.dir} (max ${maxTurns} turns)`);
    // Launched through scripts/detach.cjs, which exits at once: the Claude process is then an orphan,
    // outside the backend's process tree, so the role runner's tree-kill on restart cannot reach it.
    const specPath = `${run.outFile}.spec.json`;
    fs.writeFileSync(specPath, JSON.stringify({ file: entry.file, args: cliArgs, cwd: this.dir, env: { PATH: this.childEnv().PATH, CLAUDE_CODE_NON_INTERACTIVE: '1' }, out: run.outFile, err: `${run.outFile}.err` }), 'utf-8');
    const launcher = path.resolve(process.cwd(), 'scripts', 'detach.cjs');
    try {
      const pid = parseInt(execFileSync(process.execPath, [launcher, specPath], { env: this.childEnv(), timeout: 30000, windowsHide: true }).toString().trim(), 10);
      if (!pid) throw new Error('launcher returned no pid');
      run.pid = pid;
    } catch (e: any) {
      run.status = 'failed';
      run.error = `Could not start Claude Code: ${String(e.message).split('\n')[0].slice(0, 200)}`;
      run.endedAt = new Date().toISOString();
      this.push(run, 'error', run.error);
      this.loadRuns().push(run);
      this.saveRuns();
      return run;
    }
    this.loadRuns().push(run);
    this.saveRuns();
    this.attach(run);
    return run;
  }

  private alive(pid: number): boolean {
    if (!pid) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (e: any) {
      return e?.code === 'EPERM';
    }
  }

  /** Follow a run's event file once a second until a result arrives or its process is gone. */
  private attach(run: JobSearchRun): void {
    if (!run.outFile) return;
    const st = { run, pid: run.pid || 0, file: run.outFile, offset: 0, partial: '', timer: null as NodeJS.Timeout | null, missing: 0 };
    this.current = st;
    const tick = () => {
      try {
        if (fs.existsSync(st.file)) {
          const size = fs.statSync(st.file).size;
          if (size > st.offset) {
            const fd = fs.openSync(st.file, 'r');
            const buf = Buffer.alloc(size - st.offset);
            fs.readSync(fd, buf, 0, buf.length, st.offset);
            fs.closeSync(fd);
            st.offset = size;
            st.partial += buf.toString('utf-8');
            let i;
            while ((i = st.partial.indexOf('\n')) >= 0) {
              const line = st.partial.slice(0, i).trim();
              st.partial = st.partial.slice(i + 1);
              if (line) this.handleEvent(run, line);
            }
          }
        }
        if (run.status !== 'running') {
          if (st.partial.trim()) this.handleEvent(run, st.partial.trim());
          this.finish(run, run.status, run.error);
          return;
        }
        // Process gone: allow a couple of ticks for the last flush, then give up.
        if (!this.alive(st.pid)) {
          if (++st.missing >= 3) {
            if (st.partial.trim()) this.handleEvent(run, st.partial.trim());
            if (run.status === 'running') this.finish(run, 'failed', `Claude Code ended without a result${this.stderrTail(run)}`);
            else this.finish(run, run.status, run.error);
          }
        } else st.missing = 0;
      } catch (err: any) {
        this.logger.warn(`Run ${run.id} tail error: ${err.message}`);
      }
    };
    st.timer = setInterval(tick, 1000);
    tick();
  }

  private stderrTail(run: JobSearchRun): string {
    try {
      const t = fs.readFileSync(`${run.outFile}.err`, 'utf-8').trim();
      return t ? `: ${t.split('\n').slice(-3).join(' | ').slice(0, 300)}` : '';
    } catch {
      return '';
    }
  }

  private finish(run: JobSearchRun, status: JobSearchRun['status'], error?: string): void {
    if (this.current?.run.id === run.id) {
      if (this.current.timer) clearInterval(this.current.timer);
      this.current = null;
    }
    run.status = status === 'running' ? 'done' : status;
    if (error) run.error = error;
    if (error && !run.lines.some((l) => l.kind === 'error' && l.text === error)) this.push(run, 'error', error);
    run.endedAt = new Date().toISOString();
    this.saveRuns();
    this.emit(run);
    this.eventsGateway.server?.emit('jobsearch:update', { id: run.id, status: run.status });
    if (run.command === 'apply' && run.status === 'done') this.cleanBuildArtifacts();
  }

  /**
   * /apply compiles into cv/ and cover_letters/ and tries to delete the .aux/.log/.out/.txt leftovers itself,
   * but the headless permission classifier blocks its `cd && rm` and `/d/...` forms, so the lane does it.
   */
  private cleanBuildArtifacts(): void {
    for (const sub of ['cv', 'cover_letters']) {
      const dir = path.join(this.dir, sub);
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (!isLatexBuildArtifact(name)) continue;
        try {
          fs.unlinkSync(path.join(dir, name));
        } catch {
          /* in use; next run */
        }
      }
    }
  }

  private handleEvent(run: JobSearchRun, line: string) {
    let d: any;
    try {
      d = JSON.parse(line);
    } catch {
      this.push(run, 'text', line);
      return;
    }
    if (d.type === 'assistant') {
      for (const c of d.message?.content || []) {
        if (c.type === 'text' && c.text?.trim()) this.push(run, 'text', c.text.trim());
        else if (c.type === 'tool_use') {
          const inp = c.input || {};
          const brief = inp.command || inp.file_path || inp.path || inp.pattern || inp.url || inp.query || inp.description || inp.prompt || '';
          this.push(run, 'tool', `${c.name}${brief ? `: ${String(brief).slice(0, 160)}` : ''}`);
        }
      }
    } else if (d.type === 'result') {
      run.turns = d.num_turns;
      run.costUsd = d.total_cost_usd;
      run.result = typeof d.result === 'string' ? d.result : JSON.stringify(d.result || '');
      if (d.is_error) {
        run.status = 'failed';
        run.error = (run.result || d.subtype || 'error').slice(0, 300);
        this.push(run, 'error', run.error || 'error');
      } else {
        run.status = 'done';
        this.push(run, 'result', run.result || d.subtype || 'done');
      }
    } else if (d.type === 'system' && d.subtype === 'init') {
      this.push(run, 'system', `Session ${d.session_id || ''} (${d.model || 'model'}), ${(d.tools || []).length} tools`);
    }
  }

  stop(): { stopped: boolean } {
    if (!this.current) return { stopped: false };
    const { run, pid } = this.current;
    try {
      if (process.platform === 'win32' && pid) execFileSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
      else if (pid) process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
    this.finish(run, 'stopped', 'Stopped by user');
    return { stopped: true };
  }

  // ------------------------------------------------------------------ drain lane

  drainStatus(): DrainStatus {
    return { ...this.drain, queue: [...this.drain.queue], done: [...this.drain.done], failed: [...this.drain.failed] };
  }

  /**
   * Wait for the current run (or the one with `id`) to leave 'running'. The cap counts active time only:
   * a gap between two polls much longer than the poll interval means the machine slept (the detached
   * Claude Code process slept with it), so that gap is not held against the run.
   */
  private async waitForRun(id: string, maxMs = 30 * 60_000): Promise<JobSearchRun> {
    const pollMs = 3000;
    let start = Date.now();
    let lastPoll = start;
    for (;;) {
      const run = this.loadRuns().find((r) => r.id === id);
      if (!run) throw new Error(`run ${id} vanished`);
      if (run.status !== 'running') return run;
      const now = Date.now();
      const gap = now - lastPoll - pollMs;
      if (gap > 60_000) start += gap;
      lastPoll = now;
      if (now - start > maxMs) throw new Error(`run ${id} (${run.command}) exceeded ${Math.round(maxMs / 60000)} minutes`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  /** Drafting runs research, write, review and compile; they take 10-15 minutes when healthy. */
  private static readonly APPLY_MAX_MS = 45 * 60_000;

  /** The fit score a /apply report states (see tracker-join.ts). */
  private static fitFromResult(text?: string): string | undefined {
    return fitFromResult(text);
  }

  /** Stop a run that overran its cap so the next job can start (the detached process is killed). */
  private stopOverrun(id: string): void {
    if (this.current?.run.id === id) this.stop();
  }

  /**
   * One trigger for the whole lane: scrape -> rank -> draft (apply) each qualifying job, sequentially,
   * until the queue is empty or stopped. "Apply" here means the framework's /apply: a reviewed CV and
   * cover letter land in the archive and the tracker row reads 'drafted'; nothing is submitted (the
   * owner submits on the portal). Returns at once; poll drainStatus().
   */
  startDrain(opts: { minScore?: number; maxApply?: number; skipScrape?: boolean; skipRank?: boolean } = {}): DrainStatus {
    if (this.drain.running) throw new BadRequestException('A Job Search drain is already running');
    const inFlight = this.current?.run;
    if (inFlight && inFlight.command !== 'scrape' && inFlight.command !== 'rank' && inFlight.command !== 'apply') throw new BadRequestException(`A Job Search run is in progress (${inFlight.command}); wait for it or stop it first`);
    const minScore = opts.minScore ?? this.settingsService.getRaw().autopilot?.minScoreToApply ?? 60;
    const maxApply = Math.max(0, opts.maxApply ?? 5);
    // A scrape or rank already running (e.g. started by hand) is adopted as that phase.
    const phase: DrainStatus['phase'] = inFlight ? (inFlight.command as 'scrape' | 'rank' | 'apply') : opts.skipScrape ? (opts.skipRank ? 'apply' : 'rank') : 'scrape';
    // A running /apply is adopted as the head of the queue; the rest of the queue is built once it ends.
    const adoptedJob = inFlight?.command === 'apply' ? this.jobs().find((j) => j.url === inFlight.args) : undefined;
    const queue = inFlight?.command === 'apply' ? [{ url: inFlight.args, title: adoptedJob?.title || inFlight.args, company: adoptedJob?.company || '', score: null as number | null }] : [];
    this.drain = { running: true, phase, startedAt: new Date().toISOString(), minScore, maxApply, queue, done: [], failed: [], currentRunId: inFlight?.id, current: adoptedJob ? { url: adoptedJob.url, title: adoptedJob.title, company: adoptedJob.company, runId: inFlight!.id } : null, note: inFlight ? `adopted the running ${inFlight.command}` : undefined };
    this.drainStop = false;
    this.saveDrain();
    void this.runDrain(!!opts.skipScrape || phase !== 'scrape', !!opts.skipRank || phase === 'apply', !!inFlight);
    return this.drainStatus();
  }

  stopDrain(): { stopped: boolean } {
    if (!this.drain.running) return { stopped: false };
    this.drainStop = true;
    this.drain.note = 'Stopping';
    this.saveDrain();
    this.stop();
    return { stopped: true };
  }

  private async runDrain(skipScrape: boolean, skipRank: boolean, resume = false): Promise<void> {
    const d = this.drain;
    const log = (phase: DrainStatus['phase'], note?: string) => {
      d.phase = phase;
      if (note) d.note = note;
      this.saveDrain();
      this.eventsGateway.server?.emit('jobsearch:drain', this.drainStatus());
      this.eventsGateway.server?.emit('hunt:status', { stage: `jobsearch_drain_${phase}`, status: note || phase, timestamp: new Date().toLocaleTimeString() });
    };
    try {
      // Resuming or adopting: first let the run that is already in flight finish.
      if (resume && !d.currentRunId && this.current?.run.status === 'running') d.currentRunId = this.current.run.id;
      if (resume && d.currentRunId) {
        const inFlight = this.loadRuns().find((r) => r.id === d.currentRunId);
        if (inFlight && inFlight.status === 'running') {
          log(d.phase, `Waiting for the running ${inFlight.command}`);
          if (inFlight.command === 'apply') {
            const j = d.queue[0];
            try {
              const r = await this.waitForRun(inFlight.id, JobSearchService.APPLY_MAX_MS);
              if (j && r.status === 'done') d.done.push({ url: j.url, title: j.title, company: j.company, runId: r.id, fit: JobSearchService.fitFromResult(r.result) });
              else if (j) d.failed.push({ url: j.url, title: j.title, company: j.company, error: `${r.status}: ${(r.error || '').slice(0, 200)}` });
            } catch (err: any) {
              this.stopOverrun(inFlight.id);
              if (j) d.failed.push({ url: j.url, title: j.title, company: j.company, error: String(err.message).slice(0, 200) });
            }
            if (j) d.queue.shift();
          } else {
            const r = await this.waitForRun(inFlight.id);
            if (r.status !== 'done') throw new Error(`${inFlight.command} ${r.status}: ${r.error || ''}`);
          }
          if (inFlight.command === 'scrape') skipScrape = true;
          if (inFlight.command === 'rank') skipRank = true;
        }
        d.currentRunId = undefined;
        d.current = null;
      }
      if (!skipScrape) {
        log('scrape', 'Scraping the portals');
        const started = this.start('scrape');
        d.currentRunId = started.id;
        this.saveDrain();
        const r = await this.waitForRun(started.id);
        d.currentRunId = undefined;
        if (r.status !== 'done') throw new Error(`scrape ${r.status}: ${r.error || ''}`);
      }
      if (this.drainStop) return log('stopped', 'Stopped by user');
      if (!skipRank) {
        log('rank', 'Ranking the new postings');
        const started = this.start('rank');
        d.currentRunId = started.id;
        this.saveDrain();
        const r = await this.waitForRun(started.id);
        d.currentRunId = undefined;
        if (r.status !== 'done') throw new Error(`rank ${r.status}: ${r.error || ''}`);
      }
      if (this.drainStop) return log('stopped', 'Stopped by user');
      const tiers: Record<string, number> = { high: 85, medium: 65, low: 35 };
      const scoreOf = (j: JobSearchJob) => (typeof j.score === 'number' ? j.score : tiers[String(j.verdict || '').toLowerCase()] ?? null);
      if (!(resume && d.phase === 'apply' && d.queue.length)) d.queue = this.jobs()
        .filter((j) => !j.tracker && j.status !== 'expired' && j.status !== 'unreachable' && j.url)
        .map((j) => ({ url: j.url, title: j.title, company: j.company, score: scoreOf(j) }))
        .filter((j) => j.score !== null && j.score >= d.minScore)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, d.maxApply);
      log('apply', `${d.queue.length} job(s) at or above ${d.minScore} to draft`);
      while (d.queue.length && !this.drainStop) {
        const j = d.queue[0];
        try {
          const run = this.start('apply', j.url);
          d.currentRunId = run.id;
          d.current = { url: j.url, title: j.title, company: j.company, runId: run.id };
          this.saveDrain();
          log('apply', `Drafting ${j.title} @ ${j.company} (${d.done.length + 1}/${d.done.length + d.queue.length})`);
          const r = await this.waitForRun(run.id, JobSearchService.APPLY_MAX_MS);
          if (r.status === 'done') {
            d.done.push({ url: j.url, title: j.title, company: j.company, runId: run.id, fit: JobSearchService.fitFromResult(r.result) });
          } else d.failed.push({ url: j.url, title: j.title, company: j.company, error: `${r.status}: ${(r.error || '').slice(0, 200)}` });
        } catch (err: any) {
          if (d.currentRunId) this.stopOverrun(d.currentRunId);
          d.failed.push({ url: j.url, title: j.title, company: j.company, error: String(err.message).slice(0, 200) });
        }
        d.queue.shift();
        d.currentRunId = undefined;
        d.current = null;
      }
      log(this.drainStop ? 'stopped' : 'done', `${d.done.length} drafted, ${d.failed.length} failed, ${d.queue.length} left`);
    } catch (err: any) {
      log('failed', String(err.message).slice(0, 200));
    } finally {
      d.running = false;
      d.endedAt = new Date().toISOString();
      d.currentRunId = undefined;
      d.current = null;
      this.saveDrain();
      this.eventsGateway.server?.emit('jobsearch:drain', this.drainStatus());
    }
  }

  // ------------------------------------------------------------------ workspace data

  private readSeenJobs(): JobSearchJob[] {
    const p = path.join(this.dir, 'job_scraper', 'seen_jobs.json');
    if (!fs.existsSync(p)) return [];
    let raw: any;
    try {
      raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
    } catch {
      return [];
    }
    // The framework writes { seen: { <key>: entry } } (older builds: { jobs: ... } or a flat map).
    const entries: [string, any][] = Array.isArray(raw) ? raw.map((e: any, i: number) => [e.key || e.url || String(i), e]) : Object.entries(raw.seen || raw.jobs || raw);
    return entries
      .filter(([, e]) => e && typeof e === 'object' && (e.title || e.url))
      .map(([key, e]) => ({
        key,
        title: String(e.title || ''),
        company: String(e.company || ''),
        url: String(e.url || ''),
        portal: e.portal || e.source,
        location: [e.location_verdict || e.location, e.salary].filter(Boolean).join(' · '),
        status: e.status,
        score: typeof e.score === 'number' ? e.score : typeof e.fit === 'number' ? e.fit : null,
        verdict: e.verdict || e.recommendation || (typeof e.fit === 'string' ? e.fit : undefined),
        strengths: Array.isArray(e.strengths) ? e.strengths : undefined,
        gaps: Array.isArray(e.gaps) ? e.gaps : undefined,
        deadline: e.deadline ?? null,
        firstSeen: e.first_seen || e.seen_at || e.date,
      }));
  }

  jobs(): JobSearchJob[] {
    const tracker = this.tracker();
    // Joined by posting URL, then company + role, then role prefix (see tracker-join.ts); a drafted job must never be re-queued.
    return this.readSeenJobs()
      .map((j) => ({ ...j, tracker: matchTracker(j, tracker) }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || String(b.firstSeen || '').localeCompare(String(a.firstSeen || '')));
  }

  tracker(): TrackerRow[] {
    const p = path.join(this.dir, 'job_search_tracker.csv');
    if (!fs.existsSync(p)) return [];
    const text = fs.readFileSync(p, 'utf-8');
    const rows = parseCsv(text);
    if (!rows.length) return [];
    const header = rows[0].map((h) => h.trim());
    return rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])) as unknown as TrackerRow);
  }

  applications(): JobSearchApplication[] {
    const base = path.join(this.dir, 'documents', 'applications');
    if (!fs.existsSync(base)) return [];
    const tracker = this.tracker();
    const norm = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    return fs
      .readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const dir = path.join(base, d.name);
        const describe = (full: string, source: 'archive' | 'cv' | 'cover_letters') => {
          const st = fs.statSync(full);
          const ext = path.extname(full).toLowerCase();
          return { name: path.basename(full), size: st.size, kind: (ext === '.pdf' ? 'pdf' : ext === '.tex' ? 'tex' : ext === '.md' ? 'md' : 'other') as 'pdf' | 'tex' | 'md' | 'other', modifiedAt: st.mtime.toISOString(), source };
        };
        const files = fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((f) => f.isFile())
          .map((f) => describe(path.join(dir, f.name), 'archive'));
        // Drafts /apply compiled for this slug but has not archived yet (that is /outcome's job).
        for (const draft of this.draftFiles(d.name)) if (!files.some((f) => f.name === draft.name)) files.push(describe(draft.full, draft.source));
        files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
        const [company, ...roleParts] = d.name.split('_');
        const outcomePath = path.join(dir, 'outcome.md');
        const outcome = fs.existsSync(outcomePath) ? fs.readFileSync(outcomePath, 'utf-8').slice(0, 4000) : undefined;
        const key = norm(d.name);
        const row = tracker.find((r) => key.startsWith(norm(r.company)) && key.includes(norm(r.role).slice(0, 12))) || null;
        return { dir: d.name, company: company || d.name, role: roleParts.join(' ') || '', files, outcome, tracker: row };
      })
      .sort((a, b) => (b.files[0]?.modifiedAt || '').localeCompare(a.files[0]?.modifiedAt || ''));
  }

  /** The CV / cover letter files /apply writes for an archive slug: cv/main_<slug>.{pdf,tex}, cover_letters/cover_<slug>.{pdf,tex}. */
  private draftFiles(slug: string): { name: string; full: string; source: 'cv' | 'cover_letters' }[] {
    if (!/^[a-z0-9_]+$/i.test(slug)) return [];
    const out: { name: string; full: string; source: 'cv' | 'cover_letters' }[] = [];
    for (const [source, prefix] of [['cv', 'main_'], ['cover_letters', 'cover_']] as const) {
      for (const ext of ['.pdf', '.tex']) {
        const name = `${prefix}${slug}${ext}`;
        const full = path.resolve(this.dir, source, name);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) out.push({ name, full, source });
      }
    }
    return out;
  }

  /** Absolute path of one archive file (or of a draft still in cv/ or cover_letters/), refusing anything outside the workspace. */
  archiveFile(dir: string, file: string): string {
    const base = path.resolve(this.dir, 'documents', 'applications');
    const full = path.resolve(base, dir, file);
    if (full.startsWith(base + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) return full;
    const draft = this.draftFiles(dir).find((f) => f.name === file);
    if (draft) return draft.full;
    throw new NotFoundException('File not found');
  }
}

/** Minimal RFC 4180 CSV parser (quoted fields, embedded commas and newlines). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
