import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { BrowserService } from '../browser/browser.service';
import { ResponsesService } from '../responses/responses.service';
import { AlertService } from '../alerts/alert.service';
import { AiService } from '../ai/ai.service';
import { answeredByOwner } from '../responses/owner-replied';
import { buildDigest, classifyInboxMail, DigestEntry, InboxDigest, isNothingToDo, REJECTION, taskKey } from './inbox-digest';
import { Briefing, BriefingItem, LinkedInThread, NOTHING_TO_DO, itemKey, spokenBriefing, stepForStage, threadsNeedingReply } from './briefing';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FILE = path.join(process.cwd(), 'data', 'briefing.json');
/** Email to-dos older than this are left out of the briefing (they stay on the Applications page). */
const EMAIL_MAX_AGE_DAYS = 14;

interface Store {
  seen: Record<string, string>;
  last?: Briefing;
  digest?: InboxDigest;
  /** Tasks the owner turned down (taskKey). */
  dismissed?: string[];
}

/** Employer stages that always need the owner: only a rejection can close them (CoinsLive 2026-12-31). */
const ACTION_STAGES = ['interview', 'assessment', 'offer', 'recruiter_reply'];

/** Owner 2026-12-30: first thing in a session (and after a restart), say what employers sent and what to do. */
@Injectable()
export class BriefingService {
  private readonly logger = new Logger(BriefingService.name);
  private running = false;

  constructor(
    private readonly browser: BrowserService,
    private readonly responses: ResponsesService,
    private readonly alerts: AlertService,
    private readonly ai: AiService,
  ) {}

  private load(): Store {
    try {
      return JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
      return { seen: {} };
    }
  }

  private save(s: Store) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(s, null, 2));
  }

  lastDigest(): InboxDigest | null {
    return this.load().digest ?? null;
  }

  /**
   * Owner 2026-12-31: report every email of the last `hours`, read or unread, and the tasks for the day.
   * Rules sort each email; the local model (Ollama) writes the task line when the rules only know "read it".
   */
  async inboxDigest(hours = 24, opts: { speak?: boolean } = {}): Promise<InboxDigest> {
    // Read 3 days so older mail with a deadline still ahead is a task (Rampwork); counts stay for `hours`.
    const { mails, sent } = await this.responses.readInbox(Math.max(hours, 72));
    const replied = new Set(
      answeredByOwner(
        mails.map((m) => ({ id: m.messageId, messageId: m.messageId, fromAddress: m.fromAddress, receivedAt: new Date(m.date) })) as any,
        sent,
      ),
    );
    const entries: DigestEntry[] = mails.map((m) => ({ ...classifyInboxMail(m), replied: replied.has(m.messageId) || undefined }));
    let asked = 0;
    for (let i = 0; i < entries.length && asked < 8; i++) {
      const e = entries[i];
      if (e.group !== 'task' || e.replied || !/^Read it/.test(e.task || '')) continue;
      asked++;
      const m = mails[i];
      try {
        const r = await Promise.race([
          this.ai.completeJson<{ needsAction?: boolean; task?: string; deadline?: string }>(
            `Email to a job seeker. From: ${m.fromName} <${m.fromAddress}>\nSubject: ${m.subject}\n\n${m.text.slice(0, 2500)}\n\n` +
              'Does this email ask the reader to do something (reply, answer questions, finish an assessment or application, book a call, pay, sign in)? ' +
              'Answer as JSON: {"needsAction": true|false, "task": "<at most 12 words: what to do>", "deadline": "<the deadline as written, or empty>"}. Adverts and newsletters: needsAction false.',
            { maxTokens: 200, temperature: 0 },
          ),
          sleep(45000).then(() => null),
        ]);
        if (!r) continue;
        if (r.needsAction === false) entries[i] = { ...e, group: 'noise', task: undefined };
        else if (r.task) entries[i] = { ...e, task: String(r.task).slice(0, 120), deadline: e.deadline || (r.deadline ? String(r.deadline).slice(0, 80) : undefined) };
      } catch (err: any) {
        this.logger.warn(`Inbox report: model note failed for "${m.subject}": ${err.message}`);
      }
    }
    const store = this.load();
    const digest = buildDigest(entries, hours, new Date(), store.dismissed || []);
    store.digest = digest;
    this.save(store);
    this.logger.log(`Inbox report: ${digest.total} emails (${digest.unread} unread), ${digest.tasks.length} task(s)`);
    if (opts.speak) this.alerts.raise('briefing', digest.spoken, { repeat: 1, intervalSec: 90 });
    return digest;
  }

  /** The owner turned a task down ("CoinsLive: no"): it is left out of later reports. Matches who or subject. */
  dismiss(match: string): { dismissed: string[] } {
    const store = this.load();
    const m = (match || '').toLowerCase().trim();
    if (!m) return { dismissed: [] };
    const hits = (store.digest?.entries || []).filter((e) => `${e.who} ${e.subject}`.toLowerCase().includes(m)).map((e) => taskKey(e));
    store.dismissed = [...new Set([...(store.dismissed || []), ...hits])];
    if (store.digest) store.digest = buildDigest(store.digest.entries, store.digest.hours, new Date(), store.dismissed);
    this.save(store);
    return { dismissed: hits };
  }

  last(): Briefing | null {
    return this.load().last ?? null;
  }

  async run(opts: { speak?: boolean } = {}): Promise<Briefing> {
    if (this.running) throw new Error('A briefing is already running');
    this.running = true;
    const errors: string[] = [];
    const raw: Omit<BriefingItem, 'isNew'>[] = [];
    try {
      // 1. Gmail: fresh check, then the open employer conversations.
      // await this.responses.checkNow().catch((e) => errors.push(`email check: ${String(e.message).slice(0, 120)}`));
      // 2026-12-31: the 20-minute mail check was already running at session start, so the briefing used old data.
      // Wait for that check (up to 3 min) instead of skipping it.
      for (let tries = 0; ; tries++) {
        const err = await this.responses.checkNow().then(() => null, (e) => String(e.message));
        if (!err) break;
        if (/already running/i.test(err) && tries < 12) {
          await sleep(15000);
          continue;
        }
        errors.push(`email check: ${err.slice(0, 120)}`);
        break;
      }
      try {
        const convs = await this.responses.conversations();
        for (const c of convs as any[]) {
          if (!c.needsOwner) continue;
          const h = c.headline || {};
          const at = h.receivedAt ? new Date(h.receivedAt) : null;
          if (at && Date.now() - at.getTime() > EMAIL_MAX_AGE_DAYS * 86400000) continue;
          const who = h.company || c.application?.company || h.fromName || h.fromAddress || 'an employer';
          const about = h.subject || c.application?.title || '';
          // if (NOTHING_TO_DO.test(`${about} ${h.snippet || ''}`.slice(0, 600))) continue; // acknowledgement or rejection
          // 2026-12-31: that line dropped CoinsLive ("Thank you for applying ... reply by 2 PM"). An action stage is only
          // closed by a rejection; other emails are dropped only when they ask for nothing.
          const text = `${about} ${h.snippet || ''}`.slice(0, 1500);
          if (ACTION_STAGES.includes(c.stage) ? REJECTION.test(text) : isNothingToDo(text)) continue;
          raw.push({ key: itemKey('email', who, about), source: 'email', who, about, step: stepForStage(c.stage), at: at?.toISOString(), url: h.actionUrl || undefined });
        }
      } catch (e: any) {
        errors.push(`email list: ${String(e.message).slice(0, 120)}`);
      }

      // 1b. Inbox report: every email of the last 24 hours, read or unread, with the owner's tasks (2026-12-31).
      let digest: InboxDigest | undefined;
      try {
        digest = await this.inboxDigest(24);
      } catch (e: any) {
        errors.push(`inbox report: ${String(e.message).slice(0, 120)}`);
      }

      // 2. LinkedIn inbox and connection requests (AutoApply Chrome).
      try {
        await this.browser.acquireWithPriority('briefing', 120000);
        try {
          const page = await this.browser.getOrOpenLinkedInPage('https://www.linkedin.com/messaging/');
          if (!/\/messaging\//.test(page.url())) await page.goto('https://www.linkedin.com/messaging/', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await sleep(6000);
          const threads: LinkedInThread[] = await page.evaluate(() => {
            const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
            return Array.from(document.querySelectorAll('li.msg-conversation-listitem')).slice(0, 25).map((li) => ({
              name: clean(li.querySelector('.msg-conversation-listitem__participant-names, h3')?.textContent),
              time: clean(li.querySelector('.msg-conversation-listitem__time-stamp, time')?.textContent),
              snippet: clean(li.querySelector('.msg-conversation-card__message-snippet, p')?.textContent),
              unread: /unread/i.test(li.innerHTML.slice(0, 4000)),
            }));
          });
          for (const t of threadsNeedingReply(threads)) {
            const about = t.snippet.replace(new RegExp(`^${t.name.split(' ')[0]}:\\s*`, 'i'), '');
            raw.push({ key: itemKey('linkedin_message', t.name, about), source: 'linkedin_message', who: t.name, about, step: 'Read the message on LinkedIn and reply', at: t.time, url: 'https://www.linkedin.com/messaging/' });
          }
          await page.goto('https://www.linkedin.com/mynetwork/invitation-manager/received/', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
          await sleep(5000);
          const invites: { name: string; line: string }[] = await page.evaluate(() => {
            const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
            const main = document.querySelector('main') || document.body;
            const accepts = Array.from(main.querySelectorAll('button')).filter((b) => /^accept/i.test(clean(b.textContent)) || /^accept/i.test(b.getAttribute('aria-label') || ''));
            return accepts.slice(0, 20).map((b) => {
              const label = b.getAttribute('aria-label') || '';
              let el: HTMLElement | null = b as HTMLElement;
              for (let i = 0; i < 8 && el; i++) {
                el = el.parentElement;
                if (el && clean(el.innerText).length > 50) break;
              }
              const text = clean(el?.innerText).replace(/\b(Accept|Ignore)\b/g, '').trim();
              const m = /accept\s+(.+?)['’]s invitation/i.exec(label);
              return { name: m ? m[1] : text.split(' ').slice(0, 3).join(' '), line: text.slice(0, 140) };
            });
          });
          for (const i of invites) {
            raw.push({ key: itemKey('linkedin_invite', i.name, ''), source: 'linkedin_invite', who: i.name, about: i.line, step: 'Accept or ignore the connection request', url: 'https://www.linkedin.com/mynetwork/invitation-manager/received/' });
          }
        } finally {
          this.browser.release('briefing');
        }
      } catch (e: any) {
        errors.push(`LinkedIn: ${String(e.message).split('\n')[0].slice(0, 140)}`);
      }

      const store = this.load();
      const now = new Date().toISOString();
      const items: BriefingItem[] = raw.map((r) => ({ ...r, isNew: !store.seen[r.key] }));
      for (const i of items) store.seen[i.key] = store.seen[i.key] || now;
      // const briefing: Briefing = { at: now, items, newCount: items.filter((i) => i.isNew).length, spoken: spokenBriefing(items), errors };
      const spoken = [spokenBriefing(items), digest?.spoken].filter(Boolean).join(' ');
      const briefing: Briefing = { at: now, items, newCount: items.filter((i) => i.isNew).length, spoken, errors, digest };
      store.last = briefing;
      this.save(store);
      this.logger.log(`Briefing: ${items.length} open (${briefing.newCount} new)${errors.length ? `; errors: ${errors.join(' | ')}` : ''}`);
      // if (opts.speak !== false && items.length) this.alerts.raise('briefing', briefing.spoken, { repeat: 2, intervalSec: 90 });
      if (opts.speak !== false && (items.length || digest?.tasks.length)) this.alerts.raise('briefing', briefing.spoken, { repeat: 2, intervalSec: 90 });
      return briefing;
    } finally {
      this.running = false;
    }
  }
}
