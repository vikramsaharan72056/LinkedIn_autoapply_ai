import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { Page, Locator } from 'playwright';
import { spawn } from 'child_process';
import { SettingsService } from '../settings/settings.service';
import { EventsGateway } from '../../gateways/events.gateway';
import { BrowserService } from '../browser/browser.service';
import { AlertService } from '../alerts/alert.service';
import { humanize, detect, renderPanel, type DetectReport } from './humanize';
import { splitFirstComment, ungroundedNumbers } from './post-facts';
import { AiService } from '../ai/ai.service';
import { resolveMasterResumePath } from '../answers/work-history';

export type PostStatus = 'draft' | 'needs_input' | 'needs_rewrite' | 'approved' | 'publishing' | 'published' | 'skipped' | 'failed';

export interface PostRecord {
  id: string;
  /** Numbers in the text the facts do not contain; set = the owner checks before it is published. */
  unverified?: string[];
  /** Local calendar day the post is for (YYYY-MM-DD). */
  date: string;
  type: string;
  hookId?: number;
  hookName?: string;
  /** Text as submitted by the writer (before cleaning). */
  original: string;
  /** Cleaned text shown on the board and published. */
  text: string;
  firstLine: string;
  humanScore: number;
  verdict: DetectReport['verdict'];
  panel: string;
  flags: string[];
  changes: number;
  status: PostStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  error?: string;
  notes?: string;
  /** Generated card image (PNG) attached when publishing. */
  imagePath?: string;
  imageUrl?: string;
  /** Step-by-step record of the last publish attempt (shown on the board). */
  trace?: PostTraceStep[];
  /** Screenshot of the LinkedIn view taken when a step failed (URL under /generated/posts). */
  traceShot?: string;
}

export interface PostTraceStep {
  at: string;
  stage: string;
  detail: string;
  ok: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ROTATION_DEFAULT = ['Opinion', 'Teach', 'Proof', 'Opinion', 'Teach', 'Story', 'Offer']; // Sun..Sat

/**
 * One LinkedIn post a day, written by Claude Desktop from a brief (voice.md + master resume +
 * topics + the 21 hook formulas), cleaned by the humanizer, scored, and published through the
 * LinkedIn app only after the owner taps Approve on the board.
 */
@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);
  private readonly storePath = path.resolve(process.cwd(), 'data', 'posts', 'posts.json');
  private records: PostRecord[] | null = null;
  publishing = false;

  constructor(
    private readonly settingsService: SettingsService,
    private readonly eventsGateway: EventsGateway,
    private readonly browserService: BrowserService,
    private readonly alerts: AlertService,
    private readonly ai: AiService,
  ) {}

  // ------------------------------------------------------------------ storage

  private load(): PostRecord[] {
    if (this.records) return this.records;
    try {
      this.records = fs.existsSync(this.storePath) ? (JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as PostRecord[]) : [];
    } catch {
      this.records = [];
    }
    return this.records;
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.records || [], null, 2));
    this.eventsGateway.server?.emit('post:update', { today: this.today() });
  }

  static localDate(d = new Date()): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  today(): PostRecord | null {
    const date = PostsService.localDate();
    return this.load().find((p) => p.date === date) || null;
  }

  list(limit = 30): PostRecord[] {
    return [...this.load()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
  }

  get(id: string): PostRecord {
    const p = this.load().find((x) => x.id === id);
    if (!p) throw new NotFoundException(`Post ${id} not found`);
    return p;
  }

  // ------------------------------------------------------------------ brief for the writer

  private readFile(p: string): string {
    try {
      return fs.readFileSync(p, 'utf8');
    } catch {
      return '';
    }
  }

  private masterSections(): string {
    const s = this.settingsService.getRaw();
    const text = this.readFile(resolveMasterResumePath(s.assessment.masterResumePath));
    if (!text) return '';
    // Keep the parts a post can draw on: summary, experience, projects and the candidate facts.
    const keep = ['PROFESSIONAL SUMMARY', 'PROFESSIONAL EXPERIENCE', 'KEY PROJECTS', 'CANDIDATE FACTS'];
    const lines = text.split(/\r?\n/);
    const out: string[] = [];
    let keeping = false;
    for (const line of lines) {
      const heading = /^[A-Z][A-Z &/()-]{3,}(\s\(.*\))?$/.test(line.trim());
      if (heading) keeping = keep.some((k) => line.trim().startsWith(k));
      if (keeping) out.push(line);
    }
    return out.join('\n').slice(0, 9000);
  }

  brief(): Record<string, any> {
    const s = this.settingsService.getRaw();
    const cfg = s.posts;
    const date = PostsService.localDate();
    const weekday = new Date().getDay();
    const rotation = cfg.rotation && cfg.rotation.length === 7 ? cfg.rotation : ROTATION_DEFAULT;
    const type = rotation[weekday];
    const voice = this.readFile(path.resolve(process.cwd(), cfg.voicePath || '../resumes/voice.md'));
    let hooks: any[] = [];
    try {
      hooks = JSON.parse(this.readFile(path.resolve(process.cwd(), 'data', 'posts', 'hooks.json'))).hooks || [];
    } catch {
      hooks = [];
    }
    const recent = this.list(20)
      .filter((p) => p.status === 'published' || p.status === 'approved' || p.status === 'draft')
      .map((p) => ({ date: p.date, type: p.type, hook: p.hookName, firstLine: p.firstLine }));
    const existing = this.today();
    return {
      date,
      weekday: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday],
      type,
      typeGuide: {
        Proof: 'something that happened, with a number',
        Opinion: 'a position that could lose you followers',
        Teach: 'one thing the reader can do today',
        Story: 'a scene with dialogue and a cost',
        Offer: 'what you build (Veltora), said plainly, no apology',
      },
      alreadyWrittenToday: existing ? { status: existing.status, firstLine: existing.firstLine, verdict: existing.verdict } : null,
      topics: cfg.topics,
      hashtags: cfg.hashtags,
      product: cfg.productBlurb,
      voice,
      masterResume: this.masterSections(),
      hooks: hooks.map((h) => ({ id: h.id, name: h.name, template: h.template, best_for: h.best_for, trap: h.trap })),
      recentPosts: recent,
      rules: [
        'One idea per post. 900-1300 characters. Line 1 is the hook and must stand alone under 140 characters.',
        'Short paragraphs (1-3 lines) with a blank line between them. The turn: one line that reframes. Close with one specific question or one instruction, never both.',
        'Only facts from the master resume and voice.md. Never invent numbers, clients or outcomes; if a NUMBER is missing write {{your number}} and the post will wait for the owner.',
        'Placeholders are for missing numbers only. Never leave {{...}} for quotes, feelings, names or anecdotes: a story hook that needs a detail you do not have is the wrong hook for today, so pick another hook or write the story from the facts you do have (dates, roles, products, metrics).',
        'Do not name former employers or clients. Never in the hook line (it becomes the card image) and not in the body either: say "my last job", "a previous employer", "a medical e-commerce client". Naming the owner\'s own product (Veltora) is fine.',
        'No links in the body (put a link in a "firstComment" field instead). No emoji in the body. Hashtags: 3-6 from the hashtags list, as the last line.',
        'Avoid: em dashes, "delve", "leverage", "seamless", "game-changer", "I am thrilled", rule-of-three triads, "It is not just X, it is Y", one-word rhetorical questions, engagement bait like "Thoughts?".',
        'Do not repeat a theme or hook used in recentPosts within the last 14 days.',
        'Submit with submit_post({ text, type, hookId, hookName, firstComment? }). The reply contains a humanizer report; if the verdict is FLAGGED, rewrite once and submit again.',
      ],
    };
  }

  /**
   * Today's draft from the local model on this laptop (owner rule 2026-10-31: no Claude Desktop). Same brief and
   * rules as the Desktop prompt; the humanizer scores it and a FLAGGED draft gets one rewrite. Never publishes:
   * the owner still approves on the board.
   */
  async draftLocal(): Promise<{ post: PostRecord; panel: string; advice: string }> {
    const existing = this.today();
    if (existing && ['published', 'publishing', 'approved', 'draft', 'needs_input'].includes(existing.status)) {
      return { post: existing, panel: existing.panel, advice: `Today's post is already ${existing.status}.` };
    }
    const b = this.brief();
    const recentHooks = new Set((b.recentPosts || []).slice(0, 7).map((p: any) => p.hook));
    const hooks = (b.hooks || []).filter((h: any) => !recentHooks.has(h.name));
    const hook = hooks.length ? hooks[new Date().getDate() % hooks.length] : null;
    const write = async (feedback = '') => {
      const prompt = `Write today's LinkedIn post for the owner, in their voice.

Post type: ${b.type} (${b.typeGuide?.[b.type] || ''})
${hook ? `Hook formula: ${hook.name}: ${hook.template}${hook.trap ? ` (trap to avoid: ${hook.trap})` : ''}` : ''}
Topics to choose from: ${(b.topics || []).join('; ')}
Hashtags to pick 3-6 from: ${(b.hashtags || []).join(' ')}

Rules:
${(b.rules || []).filter((r: string) => !/submit_post/.test(r)).map((r: string) => `- ${r}`).join('\n')}

Voice guide:
${String(b.voice || '').slice(0, 2500)}

Facts you may use (nothing else):
${String(b.masterResume || '').slice(0, 3500)}

Recent posts (do not repeat their themes): ${(b.recentPosts || []).slice(0, 6).map((p: any) => p.firstLine).join(' | ')}
${feedback ? `\nYour previous draft was flagged: ${feedback}. Rewrite it to fix exactly that.` : ''}
Return JSON {"text": "<the full post, with \\n line breaks>", "firstComment": "<optional, may be empty>"}`;
      const out = await this.ai.completeJson<{ text?: string; firstComment?: string }>(prompt, { maxTokens: 900, temperature: 0.7 });
      let text = String(out?.text || '').trim();
      // A small model tends to open with the formula's name ("The List Promise: ..."): the hook line is what follows it.
      if (hook?.name) text = text.replace(new RegExp(`^${String(hook.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:\\-–]\\s*`, 'i'), '');
      if (text.length < 300) throw new Error('The local model returned a draft that is too short');
      return splitFirstComment(text, String(out?.firstComment || '').trim() || undefined);
    };
    // Every number in the post must come from the master resume, voice.md or the product blurb.
    const facts = `${b.masterResume || ''}
${b.voice || ''}
${b.product || ''}`;
    let d = await write();
    let r = this.submit({ ...d, type: b.type, hookId: hook?.id, hookName: hook?.name, notes: `Written on this laptop by ${this.ai.localModel}` });
    let invented = ungroundedNumbers(r.post.text, facts);
    // Not PASS, or a number the facts do not have, gets one rewrite: only a PASS draft with grounded numbers is
    // published without the owner (owner rule 2026-11-10, auto-publish).
    if (r.post.status === 'needs_rewrite' || r.post.verdict !== 'PASS' || invented.length) {
      const flags = r.post.flags.slice(0, 4).join('; ') || `reads machine-written (human score ${r.post.humanScore})`;
      const facts2 = invented.length ? `. These numbers are not in the facts, remove them or use only numbers from the facts: ${invented.join(', ')}` : '';
      d = await write(`${flags}${facts2}. Also make every sentence mean something literal and true from the facts: no filler jokes, no rhetorical questions with made-up answers`);
      r = this.submit({ ...d, type: b.type, hookId: hook?.id, hookName: hook?.name, notes: `Written on this laptop by ${this.ai.localModel} (second try)` });
      invented = ungroundedNumbers(r.post.text, facts);
    }
    r.post.unverified = invented.length ? invented : undefined;
    if (invented.length) {
      r.post.notes = `${r.post.notes || ''} Numbers not found in the master resume: ${invented.join(', ')}; check them before approving.`.trim();
      this.alerts.raise('post_ready', `Today's LinkedIn post needs your check: it has numbers that are not in your master resume (${invented.join(', ')}). Open the board to edit or approve it.`, { repeat: 2, intervalSec: 60 });
    }
    this.save();
    return r;
  }

  // ------------------------------------------------------------------ submit / approve / publish

  submit(input: { text: string; type?: string; hookId?: number; hookName?: string; firstComment?: string; notes?: string }): { post: PostRecord; panel: string; advice: string } {
    const date = PostsService.localDate();
    const existing = this.today();
    if (existing && (existing.status === 'published' || existing.status === 'publishing' || existing.status === 'approved')) {
      return { post: existing, panel: existing.panel, advice: `Today's post is already ${existing.status}. Nothing to do.` };
    }
    const raw = (input.text || '').trim();
    if (!raw) throw new Error('text is required');
    const h = humanize(raw);
    const d = detect(h.text);
    const placeholders = raw.match(/\{\{[^}]+\}\}/g) || [];
    const flags = [...h.flags.map((f) => `${f.name}: ${f.fix}`), ...(placeholders.length ? [`placeholders to fill: ${placeholders.join(', ')}`] : [])];
    let status: PostStatus = 'draft';
    if (placeholders.length) status = 'needs_input';
    else if (d.verdict === 'FLAGGED') status = 'needs_rewrite';
    const now = new Date().toISOString();
    const rec: PostRecord = {
      id: existing?.id || `post-${date}-${Date.now().toString(36)}`,
      date,
      type: input.type || existing?.type || 'Post',
      hookId: input.hookId ?? existing?.hookId,
      hookName: input.hookName ?? existing?.hookName,
      original: raw,
      text: h.text,
      firstLine: h.text.split('\n')[0].slice(0, 160),
      humanScore: d.humanScore,
      verdict: d.verdict,
      panel: renderPanel(d),
      flags,
      changes: h.changes.reduce((n, c) => n + c.count, 0),
      status,
      attempts: (existing?.attempts || 0) + 1,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      notes: [input.notes, input.firstComment ? `First comment: ${input.firstComment}` : ''].filter(Boolean).join('\n') || undefined,
    };
    const all = this.load();
    const idx = all.findIndex((p) => p.id === rec.id);
    if (idx >= 0) all[idx] = rec;
    else all.push(rec);
    this.save();
    this.logger.log(`Post for ${date} submitted: ${rec.verdict} ${rec.humanScore} (${status})`);
    // Card image (hook line on a branded background) so the post is not text-only.
    this.renderCard(rec).catch((err) => this.logger.warn(`Card image failed: ${err.message}`));
    this.eventsGateway.server?.emit('hunt:status', { stage: 'post', status: `Today's post ${status}: "${rec.firstLine}" (human score ${rec.humanScore} ${rec.verdict})`, timestamp: new Date().toLocaleTimeString() });
    let advice = '';
    if (status === 'needs_rewrite') advice = rec.attempts < 3 ? `Verdict FLAGGED (weakest: ${d.weakest}). Rewrite the flagged lines and call submit_post again.` : 'Still flagged after 3 attempts; the owner will edit it on the board.';
    else if (status === 'needs_input') advice = 'The draft has {{placeholders}}; the owner will fill them on the board before approving.';
    else advice = 'Stored. The owner will approve it on the AutoApply board; nothing is published until then.';
    // With auto-publish (owner rule 2026-11-10) a clean draft goes out in the session; only drafts that need the owner alert.
    const autoPublish = (this.settingsService.getRaw() as any).posts?.autoPublish !== false;
    if ((status !== 'needs_rewrite' || rec.attempts >= 3) && !(autoPublish && status === 'draft' && rec.verdict === 'PASS')) {
      this.alerts.raise('post_ready', `Today's LinkedIn post is ready for your approval: ${rec.firstLine.slice(0, 120)}. Open the board to approve or edit it.`, { repeat: 2, intervalSec: 60 });
    }
    return { post: rec, panel: rec.panel, advice };
  }

  /** Re-run the cleaner and score on edited text (board "Re-score"). */
  rescore(id: string, text: string): PostRecord {
    const rec = this.get(id);
    const before = rec.firstLine;
    const h = humanize(text.trim());
    const d = detect(h.text);
    rec.original = text.trim();
    rec.text = h.text;
    rec.firstLine = h.text.split('\n')[0].slice(0, 160);
    rec.humanScore = d.humanScore;
    rec.verdict = d.verdict;
    rec.panel = renderPanel(d);
    rec.flags = h.flags.map((f) => `${f.name}: ${f.fix}`);
    rec.updatedAt = new Date().toISOString();
    if (rec.status === 'needs_input' && !/\{\{[^}]+\}\}/.test(rec.text)) rec.status = 'draft';
    if (rec.status === 'needs_rewrite' && d.verdict !== 'FLAGGED') rec.status = 'draft';
    this.save();
    // The card shows the hook line: re-render it when that line changed, so an edited post never ships the old image.
    if (rec.firstLine !== before) this.renderCard(rec).catch((err) => this.logger.warn(`Card image failed: ${err.message}`));
    return rec;
  }

  skip(id: string): PostRecord {
    const rec = this.get(id);
    rec.status = 'skipped';
    rec.updatedAt = new Date().toISOString();
    this.alerts.clear('post_ready');
    this.save();
    return rec;
  }

  /** One tap on the board: publish the (optionally edited) text through the LinkedIn app. */
  async approve(id: string, text?: string): Promise<PostRecord> {
    const rec = this.get(id);
    if (text && text.trim() && text.trim() !== rec.original) {
      const firstLineBefore = rec.firstLine;
      this.rescore(id, text);
      // Wait for the fresh card when the hook line changed; publishing must not attach the old image.
      if (rec.firstLine !== firstLineBefore) await this.renderCard(rec).catch(() => undefined);
    }
    if (/\{\{[^}]+\}\}/.test(rec.text)) throw new Error('The post still contains {{placeholders}}; fill them first.');
    if (this.publishing) throw new Error('Another post is being published');
    rec.status = 'publishing';
    rec.updatedAt = new Date().toISOString();
    this.alerts.clear('post_ready');
    this.save();
    this.publishing = true;
    try {
      if (!rec.imagePath || !fs.existsSync(rec.imagePath)) await this.renderCard(rec).catch(() => undefined);
      await this.publish(rec);
      rec.status = 'published';
      rec.publishedAt = new Date().toISOString();
      rec.error = undefined;
      this.eventsGateway.server?.emit('hunt:status', { stage: 'post_published', status: `Published: "${rec.firstLine}"`, timestamp: new Date().toLocaleTimeString() });
      this.logger.log(`Published post for ${rec.date}`);
    } catch (err: any) {
      rec.status = 'failed';
      rec.error = String(err.message).slice(0, 300);
      this.logger.warn(`Publish failed: ${rec.error}`);
      this.eventsGateway.server?.emit('hunt:status', { stage: 'post_failed', status: `Publish failed: ${rec.error}`, timestamp: new Date().toLocaleTimeString() });
    } finally {
      this.publishing = false;
      rec.updatedAt = new Date().toISOString();
      this.save();
    }
    return rec;
  }

  // ------------------------------------------------------------------ card image

  /** Render the post's card (PNG) with scripts/render-post-card.ps1 (System.Drawing, no dependencies). */
  async renderCard(rec: PostRecord): Promise<string | null> {
    const cfg = this.settingsService.getRaw().posts;
    if (cfg.image === 'none') return null;
    // The card renderer is a Windows PowerShell script; on the Ubuntu server posts go out as text only.
    if (process.platform !== 'win32') return null;
    const lines = rec.text.split('\n').map((l) => l.trim()).filter(Boolean);
    const title = lines[0] || rec.firstLine;
    const second = lines[1] && lines[1].length <= 90 && !/^#/.test(lines[1]) ? lines[1] : rec.type ? `${rec.type} post` : '';
    const brand = /veltora/i.test(rec.text) ? cfg.brandLine || 'veltora.tech' : cfg.brandLineDefault || '';
    const dir = path.resolve(process.cwd(), 'data', 'posts', 'images');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `${rec.date}.png`);
    const script = path.resolve(process.cwd(), 'scripts', 'render-post-card.ps1');
    const q = (s: string) => `'${(s || '').replace(/'/g, "''")}'`;
    const cmd = `& ${q(script)} -Title ${q(title)} -Subtitle ${q(second)} -Footer ${q(cfg.footerLine || 'Vikram Singh  -  AI Full Stack Engineer')} -Brand ${q(brand)} -Accent ${q(cfg.accent || '#7C5CFF')} -Out ${q(out)}`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(cmd, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      child.stderr?.on('data', (d) => (err += d.toString()));
      const t = setTimeout(() => {
        child.kill();
        reject(new Error('card render timed out'));
      }, 60000);
      child.on('exit', (code) => {
        clearTimeout(t);
        code === 0 && fs.existsSync(out) ? resolve() : reject(new Error(`exit ${code}: ${err.trim().slice(0, 200)}`));
      });
      child.on('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
    rec.imagePath = out;
    rec.imageUrl = `/generated/posts/${rec.date}.png?v=${Date.now()}`;
    this.save();
    return out;
  }

  /** Board button: regenerate the card after editing the text. */
  async regenerateCard(id: string): Promise<PostRecord> {
    const rec = this.get(id);
    await this.renderCard(rec);
    return rec;
  }

  /** Attach the card through the composer's Media button (file chooser -> editor -> Next). */
  private async attachImage(page: Page, imagePath: string): Promise<void> {
    const mediaBtn = page.locator('[role="dialog"] [aria-label="Media"], [role="dialog"] button:has-text("Media"), [aria-label="Media"], button:has-text("Media")').first();
    if ((await mediaBtn.count()) === 0) throw new Error('No Media button in the composer');
    const chooser = page.waitForEvent('filechooser', { timeout: 10000 });
    await mediaBtn.click({ timeout: 5000 });
    const fc = await chooser;
    await fc.setFiles(imagePath);
    // LinkedIn opens an image editor; "Next" returns to the composer with the image attached.
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const next = page.locator('button:has-text("Next"), [aria-label="Next"]').last();
      if ((await next.count()) > 0 && (await next.isVisible().catch(() => false))) {
        await next.click({ timeout: 5000 }).catch(() => undefined);
        break;
      }
      await sleep(600);
    }
    // Wait for the preview to appear in the share box.
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      const ok = await page.evaluate(() => !!document.querySelector('[role="dialog"] img[src^="blob:"], [role="dialog"] img[src*="media.licdn"], [role="dialog"] img[alt*="preview" i], img[src^="blob:"]')).catch(() => false);
      if (ok) return;
      await sleep(700);
    }
    throw new Error('The image did not appear in the composer');
  }

  // ------------------------------------------------------------------ publish trace

  private step(rec: PostRecord, stage: string, detail: string, ok = true): void {
    const st: PostTraceStep = { at: new Date().toISOString(), stage, detail: detail.slice(0, 400), ok };
    rec.trace = [...(rec.trace || []), st].slice(-40);
    rec.updatedAt = st.at;
    if (ok) this.logger.log(`[post:${stage}] ${st.detail}`);
    else this.logger.warn(`[post:${stage}] ${st.detail}`);
    this.eventsGateway.server?.emit('hunt:status', { stage: `post_${stage}`, status: st.detail, timestamp: new Date().toLocaleTimeString(), ok });
    if (this.records?.includes(rec)) this.save();
  }

  /** Best-effort screenshot of the LinkedIn view for the trace (a hidden app window makes it time out). */
  private async shot(page: Page, rec: PostRecord, label: string): Promise<string | null> {
    try {
      const dir = path.resolve(process.cwd(), 'data', 'posts', 'images');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `trace-${rec.date}-${label}.png`);
      await page.bringToFront().catch(() => undefined);
      await page.screenshot({ path: file, timeout: 8000 });
      rec.traceShot = `/generated/posts/${path.basename(file)}?v=${Date.now()}`;
      return file;
    } catch (err: any) {
      this.logger.warn(`Trace screenshot failed: ${String(err.message).slice(0, 100)}`);
      return null;
    }
  }

  private scratchRecord(id: string): PostRecord {
    return { id, date: id, type: 'Teach', original: '', text: '', firstLine: '', humanScore: 0, verdict: 'REVIEW', panel: '', flags: [], changes: 0, status: 'draft', attempts: 0, createdAt: '', updatedAt: '' };
  }

  /** The owner saw the post in the feed although the composer never reported closing. */
  markPublished(id: string): PostRecord {
    const rec = this.get(id);
    rec.status = 'published';
    rec.publishedAt = rec.publishedAt || new Date().toISOString();
    rec.error = undefined;
    this.alerts.clear('post_ready');
    this.step(rec, 'manual', 'Marked as published by the owner (seen in the LinkedIn feed)');
    return rec;
  }

  // ------------------------------------------------------------------ composer

  private static readonly EDITOR_SELECTOR = [
    '[role="dialog"] [role="textbox"][contenteditable="true"]',
    '[role="dialog"] .ql-editor[contenteditable="true"]',
    '[role="dialog"] [contenteditable="true"]',
    '[role="dialog"] textarea',
    '[role="textbox"][contenteditable="true"]',
    '.ql-editor[contenteditable="true"]',
    '[aria-placeholder*="talk about" i]',
    '[data-placeholder*="talk about" i]',
    'div[contenteditable="true"]',
  ].join(', ');

  /** The composer's text box, if one is visible right now (whatever markup this build of the app uses). */
  private async findEditor(page: Page): Promise<Locator | null> {
    const all = page.locator(PostsService.EDITOR_SELECTOR);
    const n = Math.min(await all.count().catch(() => 0), 8);
    for (let i = 0; i < n; i++) {
      const el = all.nth(i);
      if (await el.isVisible().catch(() => false)) return el;
    }
    return null;
  }

  /** The share box is open when its own buttons (Post, Media, Proofread, emoji, Dismiss) are on screen. */
  private async composerMarkers(page: Page): Promise<string[]> {
    const btns = await this.visibleButtons(page);
    return btns.filter((b) => /^(\/Post$|Media\/|.*Proofread|Show Emoji Picker|Expand content types|Dismiss\/)/i.test(b));
  }

  /** Every editable element on the page, for the error message when the text box is not recognised. */
  private editorsOnPage(page: Page): Promise<string[]> {
    return page
      .evaluate(() =>
        Array.from(document.querySelectorAll('[contenteditable="true"], textarea, [role="textbox"]')).map((e) => {
          const h = e as HTMLElement;
          const ph = e.getAttribute('aria-placeholder') || e.getAttribute('data-placeholder') || e.getAttribute('aria-label') || '-';
          return `${e.tagName.toLowerCase()} role=${e.getAttribute('role') || '-'} class=${(h.className || '').toString().slice(0, 40)} ph=${ph.slice(0, 40)} visible=${h.offsetParent !== null}`;
        }),
      )
      .catch(() => []);
  }

  /**
   * A composer with an empty text box: reuse one that is already open (a run killed by a backend restart
   * leaves it open, with text in it), otherwise click "Start a post" and wait for the editor.
   */
  private async openOrReuseComposer(page: Page, rec: PostRecord): Promise<Locator> {
    let editor = await this.findEditor(page);
    if (editor) {
      const leftover = (await editor.innerText().catch(() => '')).trim();
      await editor.click({ timeout: 5000 }).catch(() => undefined);
      if (leftover) {
        await page.keyboard.press('Control+A');
        await page.keyboard.press('Delete');
        await sleep(300);
      }
      this.step(rec, 'composer', `Composer was already open; reused it${leftover ? ` (cleared ${leftover.length} leftover characters)` : ''}`);
      return editor;
    }
    const candidates = ['button:has-text("Start a post")', '[aria-label*="Start a post"]', 'button:has-text("Draft a post")', 'button:has-text("Create a post")', '[aria-label*="Create a post"]'];
    let clicked = '';
    for (const sel of candidates) {
      const btn = page.locator(sel).first();
      if ((await btn.count()) === 0 || !(await btn.isVisible().catch(() => false))) continue;
      await btn.click({ timeout: 5000 }).catch(() => undefined);
      clicked = sel;
      break;
    }
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      editor = await this.findEditor(page);
      if (editor) break;
      await sleep(700);
    }
    if (editor) {
      this.step(rec, 'composer', `Opened the composer (${clicked || 'editor appeared'})`);
      return editor;
    }
    const markers = await this.composerMarkers(page);
    const editors = await this.editorsOnPage(page);
    throw new Error(
      markers.length
        ? `The composer is open (${markers.join(', ')}) but its text box was not recognised. Editable elements: ${editors.join(' ; ') || 'none'}`
        : `Could not open the composer${clicked ? ` (clicked ${clicked})` : ' (no "Start a post" button on the feed)'}. Buttons seen: ${(await this.visibleButtons(page)).slice(0, 12).join(' | ')}`,
    );
  }

  private async typeText(page: Page, editor: Locator, text: string): Promise<number> {
    await editor.click({ timeout: 5000 });
    await sleep(300);
    // Paragraph by paragraph so the editor keeps the blank lines.
    const paragraphs = text.replace(/\r/g, '').split('\n');
    for (let i = 0; i < paragraphs.length; i++) {
      if (paragraphs[i]) await page.keyboard.insertText(paragraphs[i]);
      if (i < paragraphs.length - 1) await page.keyboard.press('Enter');
    }
    await sleep(1000);
    return (await editor.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().length;
  }

  private async waitComposerClosed(page: Page, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const editor = await this.findEditor(page);
      const toast = await page.evaluate(() => /post successful|your post was shared|post was published/i.test(document.body.innerText || '')).catch(() => false);
      if (!editor || toast) return true;
      await sleep(800);
    }
    return false;
  }

  /** After a failure before Post was clicked: leave no half-written composer behind, so the retry starts clean. */
  private async discardComposer(page: Page): Promise<void> {
    try {
      if (!(await this.findEditor(page))) return;
      const dismiss = page.locator('[role="dialog"] [aria-label="Dismiss"], [role="dialog"] button:has-text("Dismiss")').first();
      if ((await dismiss.count()) > 0) await dismiss.click({ timeout: 3000 }).catch(() => undefined);
      else await page.keyboard.press('Escape').catch(() => undefined);
      await sleep(800);
      const discard = page.locator('button:has-text("Discard")').first();
      if ((await discard.count()) > 0) await discard.click({ timeout: 3000 }).catch(() => undefined);
    } catch {
      /* best effort */
    }
  }

  /** Drive the LinkedIn app's share box: Start a post -> type -> Post. Every step lands in rec.trace. */
  private async publish(rec: PostRecord): Promise<void> {
    rec.trace = [];
    rec.traceShot = undefined;
    rec.attempts = (rec.attempts || 0) + 1;
    const want = rec.text.replace(/\s+/g, ' ').trim().length;
    const withImage = !!rec.imagePath && fs.existsSync(rec.imagePath);
    this.step(rec, 'start', `Attempt ${rec.attempts}: ${want} characters${withImage ? ', with the card image' : ', no image'}`);
    // The owner pressed Approve: take the view even when a background scan holds it (it yields between steps).
    const holder = this.browserService.busy;
    if (holder && holder !== 'posts') this.step(rec, 'view', `Waiting for the LinkedIn view (busy with ${holder})`);
    await this.browserService.acquireWithPriority('posts', 90000);
    let page: Page | null = null;
    let stage = 'view';
    try {
      page = await this.browserService.getOrOpenLinkedInPage('https://www.linkedin.com/feed/');
      this.step(rec, 'view', `LinkedIn view acquired (${page.url()})`);
      stage = 'feed';
      if (!/linkedin\.com\/feed\/?/.test(page.url())) await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3000);
      this.step(rec, 'feed', `Feed open (${page.url()})`);

      stage = 'composer';
      const editor = await this.openOrReuseComposer(page, rec);

      stage = 'text';
      let typed = await this.typeText(page, editor, rec.text);
      if (typed < Math.min(40, want * 0.5)) {
        // Some builds ignore insertText: type key by key once.
        await editor.click({ timeout: 5000 }).catch(() => undefined);
        await page.keyboard.press('Control+A');
        await page.keyboard.press('Delete');
        await page.keyboard.type(rec.text.replace(/\r/g, ''), { delay: 4 });
        await sleep(1000);
        typed = (await editor.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().length;
      }
      if (typed < Math.min(40, want * 0.5)) throw new Error(`The composer did not accept the text (${typed} of ${want} characters landed)`);
      this.step(rec, 'text', `Text typed: ${typed} of ${want} characters are in the editor`);

      stage = 'image';
      if (withImage) {
        try {
          await this.attachImage(page, rec.imagePath!);
          await sleep(1500);
          this.step(rec, 'image', `Card attached (${path.basename(rec.imagePath!)})`);
        } catch (err: any) {
          // The image must not block the post: close any media sub-dialog and go on text-only.
          await this.shot(page, rec, 'image');
          await page.keyboard.press('Escape').catch(() => undefined);
          await sleep(800);
          if (!(await this.findEditor(page))) throw new Error(`Image attach failed (${String(err.message).slice(0, 120)}) and closing the media dialog also closed the composer`);
          this.step(rec, 'image', `Image skipped: ${String(err.message).slice(0, 160)}; posting text only`, false);
        }
      } else {
        this.step(rec, 'image', 'No card image for this post');
      }

      stage = 'post';
      const postBtn = async (): Promise<Locator | null> => {
        const b = page!.locator('[role="dialog"] button, dialog button, button').filter({ hasText: /^\s*Post\s*$/ }).last();
        return (await b.count()) > 0 && (await b.isVisible().catch(() => false)) ? b : null;
      };
      let btn = await postBtn();
      if (!btn) throw new Error(`No Post button. Buttons seen: ${(await this.visibleButtons(page)).slice(0, 12).join(' | ')}`);
      if (await btn.isDisabled().catch(() => false)) {
        await sleep(2500);
        btn = (await postBtn()) || btn;
        if (await btn.isDisabled().catch(() => false)) throw new Error('The Post button is disabled (LinkedIn is still processing the text or the image)');
      }
      await btn.click({ timeout: 8000 });
      this.step(rec, 'post', 'Clicked Post');

      stage = 'confirm';
      if (!(await this.waitComposerClosed(page, 20000))) {
        await this.shot(page, rec, 'post');
        const again = await postBtn();
        if (again && !(await again.isDisabled().catch(() => false))) {
          this.step(rec, 'post', 'Composer still open after 20s; clicking Post a second time', false);
          await again.click({ timeout: 8000 }).catch(() => undefined);
          if (!(await this.waitComposerClosed(page, 20000))) throw new Error('Clicked Post twice but the composer stayed open. Check the LinkedIn app: if the post is in your feed, press "Mark published", otherwise Retry.');
        } else {
          throw new Error('Clicked Post but the composer stayed open with no Post button left. Check the LinkedIn app: if the post is in your feed, press "Mark published", otherwise Retry.');
        }
      }
      this.step(rec, 'confirm', 'Composer closed: LinkedIn accepted the post');
    } catch (err: any) {
      if (page) {
        if (!rec.traceShot) await this.shot(page, rec, 'failed');
        this.step(rec, stage, `Failed: ${String(err.message).slice(0, 300)}`, false);
        // Never discard after Post was clicked: the post may be going out; the owner decides.
        if (stage !== 'confirm') await this.discardComposer(page);
      } else {
        this.step(rec, stage, `Failed: ${String(err.message).slice(0, 300)}`, false);
      }
      throw err;
    } finally {
      this.browserService.release('posts');
    }
  }

  private async openComposer(page: Page): Promise<boolean> {
    try {
      await this.openOrReuseComposer(page, this.scratchRecord('debug'));
      return true;
    } catch {
      return false;
    }
  }

  private visibleButtons(page: Page): Promise<string[]> {
    return page
      .evaluate(() =>
        Array.from(document.querySelectorAll('button, a[role="button"]'))
          .filter((b) => (b as HTMLElement).offsetParent !== null)
          .map((b) => `${b.getAttribute('aria-label') || ''}/${(b.textContent || '').replace(/\s+/g, ' ').trim()}`.slice(0, 50))
          .filter((t) => t.length > 1),
      )
      .catch(() => []);
  }

  /** Diagnostics: open the composer, describe it (optionally test the image upload), then close it without posting. */
  async debugComposer(attach = false): Promise<Record<string, any>> {
    const free = !this.browserService.busy || this.browserService.busy === 'posts';
    if (!free) throw new Error(`LinkedIn view is busy (${this.browserService.busy})`);
    this.browserService.acquire('posts');
    try {
      const page = await this.browserService.getOrOpenLinkedInPage('https://www.linkedin.com/feed/');
      if (!/linkedin\.com\/feed\/?/.test(page.url())) await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(3000);
      const before = await this.visibleButtons(page);
      const opened = await this.openComposer(page);
      const after = await this.visibleButtons(page);
      const editors = await page
        .evaluate(() => Array.from(document.querySelectorAll('[contenteditable="true"], textarea')).map((e) => `${e.tagName}#${e.id || ''} role=${e.getAttribute('role') || ''} class=${(e.className || '').toString().slice(0, 60)} ph=${e.getAttribute('aria-placeholder') || e.getAttribute('data-placeholder') || ''}`))
        .catch(() => []);
      let attachResult: string = 'not tested';
      if (attach && opened) {
        try {
          const sample = path.resolve(process.cwd(), 'data', 'posts', 'images', 'sample-card.png');
          if (!fs.existsSync(sample)) {
            const tmp: PostRecord = { id: 'sample', date: 'sample-card', type: 'Teach', original: '', text: 'Sample card: the image upload test.\nSecond line.', firstLine: 'Sample card: the image upload test.', humanScore: 0, verdict: 'REVIEW', panel: '', flags: [], changes: 0, status: 'draft', attempts: 0, createdAt: '', updatedAt: '' };
            await this.renderCard(tmp);
          }
          await this.attachImage(page, sample);
          attachResult = 'image attached and previewed';
        } catch (err: any) {
          attachResult = `attach failed: ${String(err.message).slice(0, 160)}. Buttons: ${(await this.visibleButtons(page)).slice(0, 14).join(' | ')}`;
        }
      }
      await page.keyboard.press('Escape').catch(() => undefined);
      await sleep(800);
      const discard = page.locator('button:has-text("Discard")').first();
      if ((await discard.count()) > 0) await discard.click({ timeout: 3000 }).catch(() => undefined);
      return { url: page.url(), opened, editors, attachResult, buttonsBefore: before.slice(0, 25), buttonsAfter: after.slice(0, 25) };
    } finally {
      this.browserService.release('posts');
    }
  }
}
