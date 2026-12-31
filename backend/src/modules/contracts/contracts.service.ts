import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { gunzipSync } from 'zlib';
import { ContractLead } from '../../database/entities/contract-lead.entity';
import { HiristJudgeService } from '../hirist-judge/hirist-judge.service';
import { ExternalApplyService } from '../external-apply/external-apply.service';
import { fromHimalayas, fromHnComment, himalayasEligible, himalayasFullTime, HimalayasJob, isFullTime, isOurRoleTitle, LeadDraft, minYears, parseLiveLeads } from './contract-sources';
import { fromArbeitnow, fromJobicy, fromRemoteOk, fromRemotive } from './remote-boards';
import { chromium } from 'playwright';
import { fromWaas, waasKeep } from './waas-source';
import { WELLFOUND_INDIA_TAG, WELLFOUND_ROLE_TAGS, fromWellfound, wellfoundDetailFromHtml, wellfoundKeep, wellfoundListings } from './wellfound-source';
import { targetSignals } from '../local-judge/target-signals';
import { fromXing, SitemapEntry, xingCandidates, xingPosting } from './xing-source';

export interface ContractsSettings {
  enabled: boolean;
  /** Himalayas searches (Contractor roles only). */
  himalayasQueries: string[];
  /** Full-time remote roles on Himalayas open to India or worldwide. */
  himalayasFullTime: boolean;
  fullTimeQueries: string[];
  /** Full-time postings older than this are not added. */
  fullTimeMaxDays: number;
  /** Remotive, RemoteOK, Jobicy (remote, open to India) and Arbeitnow (Germany, visa sponsorship stated) each hunt. */
  remoteBoards: boolean;
  /** Wellfound, read in the AutoApply Chrome where the owner is logged in (2026-12-29). */
  wellfound: boolean;
  /** Result pages per Wellfound search (10 companies a page) and job pages opened for details per run. */
  wellfoundMaxPages: number;
  wellfoundMaxDetails: number;
  /** Wellfound postings older than this are not added (it reposts often). */
  wellfoundMaxDays: number;
  /** Y Combinator's Work at a Startup, read in the AutoApply Chrome (owner logged in, 2026-12-29). */
  waas: boolean;
  /** Index pages of 100 engineering jobs read per run, and the age limit. */
  waasMaxPages: number;
  waasMaxDays: number;
  /** Read the latest Hacker News "Who is hiring?" thread for contract / freelance comments. */
  hackerNews: boolean;
  /** Read XING's job sitemaps once a day for fully remote English roles open beyond Europe. */
  xing: boolean;
  /** Posting pages read per XING run (one every 1.5 s). */
  xingMaxPages: number;
  lastXingAt?: string;
  lastXingSummary?: string;
  /** Hunt at most this often (sessions call hunt()). */
  everyHours: number;
  /** Jobs asking this many years or more are out of scope (owner rule: up to 4 years). */
  maxMinYears: number;
  lastHuntAt?: string;
  lastHuntSummary?: string;
  importedAt?: string;
}

const DEFAULTS: ContractsSettings = {
  enabled: true,
  himalayasQueries: ['full stack', 'python', 'react', 'node.js', 'llm', 'ai engineer', 'fastapi', 'next.js'],
  himalayasFullTime: true,
  fullTimeQueries: ['ai engineer', 'llm engineer', 'generative ai', 'full stack engineer', 'founding engineer', 'product engineer', 'python developer', 'node.js', 'react'],
  fullTimeMaxDays: 14,
  remoteBoards: true,
  wellfound: true,
  wellfoundMaxPages: 8,
  wellfoundMaxDetails: 40,
  wellfoundMaxDays: 30,
  waas: true,
  waasMaxPages: 10,
  waasMaxDays: 60,
  hackerNews: true,
  xing: true,
  xingMaxPages: 250,
  everyHours: 6,
  maxMinYears: 5,
};

export const CONTRACT_STATUSES = ['new', 'shortlisted', 'applied', 'interview', 'won', 'lost', 'skipped'] as const;

/**
 * The Contracts board (owner request 2026-11-10: merge the "Google Jobs" client-hunting kit into AutoApply).
 * Leads come from the kit's live-leads file, Himalayas (Contractor) and Hacker News; the Hirist rules judge scope
 * (MERN or Python/AI, excluded stacks), plus eligibility for India and the experience cap. Applying goes through
 * the employer-site engine, whose review-first rule still applies, or by hand with the kit's proposals.
 */
@Injectable()
export class ContractsService implements OnModuleInit {
  private readonly logger = new Logger(ContractsService.name);
  /** Copy of the kit's playbooks, resumes and proposals (git-ignored: personal strategy and contacts). */
  readonly kitDir = path.resolve(process.cwd(), 'data', 'contracts');
  private readonly settingsPath = path.resolve(process.cwd(), 'data', 'contracts.json');
  private hunting = false;
  private xingRunning = false;
  /** Posting address -> day read, so a page is read once. */
  private readonly xingSeenPath = path.resolve(process.cwd(), 'data', 'xing-seen.json');

  constructor(
    @InjectRepository(ContractLead) private readonly repo: Repository<ContractLead>,
    private readonly judge: HiristJudgeService,
    private readonly externalApply: ExternalApplyService,
  ) {}

  async onModuleInit() {
    // First start: bring in the kit's real leads (the dashboard's sample leads were placeholders and are not imported).
    if (!this.settings().importedAt) {
      setTimeout(() => this.importKit().catch((e) => this.logger.warn(`Contracts import failed: ${e.message}`)), 5000);
    }
  }

  settings(): ContractsSettings {
    try {
      return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) };
    } catch {
      return { ...DEFAULTS };
    }
  }

  update(patch: Partial<ContractsSettings>): ContractsSettings {
    const next = { ...this.settings(), ...patch };
    fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
    fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2));
    return next;
  }

  // ---------------------------------------------------------------- judging

  /** Same scope rules as Hirist, plus: open to India, not past its deadline, and not asking 5+ years. */
  private verdict(d: LeadDraft): { inScope: boolean; score: number; why: string } {
    const text = `${d.title}\n${d.description || ''}`;
    const j = this.judge.judge(d.title, d.description || '');
    const reasons: string[] = [];
    let inScope = j.inScope;
    if (!j.inScope) reasons.push(j.summary.replace(/for Hirist/g, ''));
    const excl = this.judge.excludedHit({ title: d.title, techStack: [] } as any);
    if (excl) {
      inScope = false;
      reasons.push(`title names ${excl.stacks.join(', ')}`);
    }
    const yrs = minYears(text);
    if (yrs !== null && yrs >= this.settings().maxMinYears) {
      inScope = false;
      reasons.push(`asks ${yrs}+ years`);
    }
    // Not engineering work: tutoring, writing, science/medical "expert" data gigs, Salesforce (not the owner's stacks).
    if (/\b(tutor|teacher|instructor|teaching|chemistry|biology|life sciences?|physics|mathematics|medical|legal|finance expert|stem expert|ph\.?d|writer|translator|salesforce|sap|servicenow)\b|^\s*(apac|usa|uk|emea)\s*\|/i.test(d.title)) {
      inScope = false;
      reasons.push('not engineering work for your stack (title)');
    }
    if (isFullTime(d) && !isOurRoleTitle(d.title)) {
      inScope = false;
      reasons.push('not a software or AI engineering title');
    }
    if (/^restricted/i.test(d.eligibility || '')) {
      inScope = false;
      reasons.push(`not open to India (${d.eligibility})`);
    }
    if (d.deadline && d.deadline.getTime() < Date.now()) {
      inScope = false;
      reasons.push(`deadline passed (${d.deadline.toISOString().slice(0, 10)})`);
    }
    const why = inScope ? `${j.families.join(' + ')}: ${j.matched.slice(0, 8).join(', ')}${yrs !== null ? `; asks ${yrs}+ years` : ''}` : reasons.join('; ');
    if (inScope && isFullTime(d)) {
      // Full-time roles are ranked by the career target (AI-first, startup, stated pay), like LinkedIn ones.
      const sig = targetSignals(d.title, d.description || '');
      const score = Math.max(0, Math.min(100, j.score + sig.parts.reduce((n, [, v]) => n + v, 0)));
      return { inScope, score, why: [why, ...sig.parts.map(([k, v]) => `${k} (${v > 0 ? '+' : ''}${v})`)].join('; ') };
    }
    return { inScope, score: inScope ? j.score : 0, why };
  }

  /** The same role already on the board from another source (RedChip from the kit and from Himalayas). */
  private async isDuplicate(d: LeadDraft): Promise<boolean> {
    const company = (d.company || '').trim();
    if (!company) return false;
    const same = await this.repo.createQueryBuilder('l').where('LOWER(l.company) = LOWER(:c)', { c: company }).getMany();
    if (!same.length) return false;
    const STOP = new Set(['senior', 'junior', 'contract', 'contractor', 'remote', 'engineer', 'developer', 'software', 'swe', 'the', 'and', 'for', 'full', 'stack', 'fully']);
    const words = (t: string) => new Set((t || '').toLowerCase().replace(/[^a-z0-9.+# ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
    const mine = words(d.title);
    return same.some((l) => {
      const theirs = words(l.title);
      const shared = [...mine].filter((w) => theirs.has(w)).length;
      return shared >= 2 || (shared >= 1 && Math.min(mine.size, theirs.size) <= 2) || l.title.toLowerCase() === d.title.toLowerCase();
    });
  }

  /** Re-judge every lead still marked new / skipped by the hunt (after rule changes). The owner's statuses stay. */
  async rejudge(): Promise<{ changed: number }> {
    let changed = 0;
    for (const l of await this.repo.find()) {
      if (!['new', 'skipped'].includes(l.status)) continue;
      const v = this.verdict({ externalId: l.externalId, source: l.source, company: l.company, title: l.title, url: l.url, description: l.description, pay: l.pay, eligibility: l.eligibility, deadline: l.deadline });
      const status = v.inScope ? 'new' : 'skipped';
      if (status !== l.status || v.why !== l.why) {
        Object.assign(l, { inScope: v.inScope, score: v.score, why: v.why, status });
        await this.repo.save(l);
        changed++;
      }
    }
    return { changed };
  }

  /** Insert new leads (unique externalId); existing ones keep the owner's status and notes. */
  private async upsert(drafts: LeadDraft[]): Promise<{ added: number; inScope: number }> {
    let added = 0;
    let inScope = 0;
    for (const d of drafts) {
      if (!d.externalId || !d.title) continue;
      if (await this.repo.count({ where: { externalId: d.externalId } })) continue;
      if (await this.isDuplicate(d)) continue;
      const v = this.verdict(d);
      await this.repo.save(
        this.repo.create({
          externalId: d.externalId,
          source: d.source,
          company: d.company || '',
          title: d.title,
          url: d.url || '',
          applyUrl: d.applyUrl || null,
          pay: d.pay || '',
          eligibility: d.eligibility || '',
          description: d.description || '',
          tier: d.tier || '',
          inScope: v.inScope,
          score: v.score,
          why: v.why,
          status: v.inScope ? 'new' : 'skipped',
          postedAt: d.postedAt || null,
          deadline: d.deadline || null,
          notes: d.notes || '',
        }),
      );
      added++;
      if (v.inScope) inScope++;
    }
    return { added, inScope };
  }

  // ---------------------------------------------------------------- sources

  /** The kit's 08_Live_Leads file (copied to data/contracts, or read from the original folder). */
  async importKit(): Promise<{ added: number; inScope: number; file: string }> {
    const candidates = [path.join(this.kitDir, '08_Live_Leads_2026-10.md'), 'C:\\Users\\vikra\\Google Jobs\\08_Live_Leads_2026-10.md'];
    const file = candidates.find((f) => fs.existsSync(f));
    if (!file) throw new NotFoundException('08_Live_Leads_2026-10.md not found in backend/data/contracts or the Google Jobs folder');
    const r = await this.upsert(parseLiveLeads(fs.readFileSync(file, 'utf8')));
    this.update({ importedAt: new Date().toISOString() });
    this.logger.log(`Contracts: imported ${r.added} lead(s) from ${path.basename(file)} (${r.inScope} in scope)`);
    return { ...r, file };
  }

  private async getJson(url: string): Promise<any> {
    const res = await fetch(url, { headers: { 'user-agent': 'AutoApply contracts board' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
    return res.json();
  }

  async huntHimalayas(): Promise<{ seen: number; added: number; inScope: number }> {
    const drafts: LeadDraft[] = [];
    let seen = 0;
    for (const q of this.settings().himalayasQueries) {
      try {
        const d = await this.getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&employment_type=Contractor`);
        for (const j of (d.jobs || []) as HimalayasJob[]) {
          seen++;
          if (!/contract/i.test(j.employmentType || '')) continue;
          // Not open to India: never stored (the board would fill up with US-only roles).
          if (!himalayasEligible(j)) continue;
          drafts.push(fromHimalayas(j));
        }
      } catch (err: any) {
        this.logger.warn(`Himalayas "${q}": ${err.message}`);
      }
    }
    const r = await this.upsert(drafts);
    return { seen, ...r };
  }

  /** Full-time remote roles: newest first, once for roles open to India and once for worldwide ones. */
  async huntHimalayasFullTime(): Promise<{ seen: number; added: number; inScope: number }> {
    const s = this.settings();
    const drafts = new Map<string, LeadDraft>();
    let seen = 0;
    for (const q of s.fullTimeQueries) {
      for (const where of ['country=India', 'worldwide=true']) {
        try {
          const d = await this.getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&employment_type=Full%20Time&${where}&sort=recent`);
          for (const j of (d.jobs || []) as HimalayasJob[]) {
            seen++;
            if (!himalayasFullTime(j, s.fullTimeMaxDays)) continue;
            const lead = fromHimalayas(j);
            drafts.set(lead.externalId, lead);
          }
        } catch (err: any) {
          this.logger.warn(`Himalayas full-time "${q}" (${where}): ${err.message}`);
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    const r = await this.upsert([...drafts.values()]);
    return { seen, ...r };
  }

  /** International feeds (owner request 2026-12-28). One failing feed never stops the others; each reports its own count. */
  async huntRemoteBoards(): Promise<{ seen: number; added: number; inScope: number; perSource: string }> {
    const maxDays = this.settings().fullTimeMaxDays;
    const per: Record<string, { seen: number; kept: number; error?: string }> = {};
    const drafts = new Map<string, LeadDraft>();
    const take = (src: string, items: any[], conv: (j: any, d: number) => LeadDraft | null) => {
      per[src] = per[src] || { seen: 0, kept: 0 };
      for (const j of items) {
        per[src].seen++;
        const d = conv(j, maxDays);
        if (d && !drafts.has(d.externalId)) {
          drafts.set(d.externalId, d);
          per[src].kept++;
        }
      }
    };
    const run = async (src: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (err: any) {
        per[src] = { ...(per[src] || { seen: 0, kept: 0 }), error: String(err.message).slice(0, 80) };
        this.logger.warn(`${src} feed: ${err.message}`);
      }
    };
    await run('remotive', async () => {
      for (const c of ['software-dev', 'ai-ml']) take('remotive', (await this.getJson(`https://remotive.com/api/remote-jobs?category=${c}`)).jobs || [], fromRemotive);
    });
    await run('remoteok', async () => {
      const d = await this.getJson('https://remoteok.com/api');
      take('remoteok', Array.isArray(d) ? d.slice(1) : [], fromRemoteOk);
    });
    await run('jobicy', async () => {
      for (const geo of ['apac', 'asia', 'india', '']) {
        const d = await this.getJson(`https://jobicy.com/api/v2/remote-jobs?count=100&industry=dev${geo ? `&geo=${geo}` : ''}`).catch(() => ({ jobs: [] }));
        take('jobicy', d.jobs || [], fromJobicy);
        await new Promise((r) => setTimeout(r, 1000));
      }
    });
    await run('arbeitnow', async () => {
      for (let page = 1; page <= 3; page++) {
        const d = await this.getJson(`https://www.arbeitnow.com/api/job-board-api?page=${page}`);
        take('arbeitnow', d.data || [], fromArbeitnow);
        if (!d.links?.next) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
    });
    const r = await this.upsert([...drafts.values()]);
    const seen = Object.values(per).reduce((a, x) => a + x.seen, 0);
    const perSource = Object.entries(per).map(([k, v]) => `${k} ${v.kept}/${v.seen}${v.error ? ` (failed: ${v.error})` : ''}`).join(', ');
    return { seen, ...r, perSource };
  }

  /**
   * Wellfound: open /jobs in the AutoApply Chrome, take the page's own search request as a template, replay it with
   * our filters (full-time, our five roles; remote worldwide, then India), keep listings open to India, then read each
   * kept job's page for its description. The India search goes last, so the owner's Wellfound search ends on it.
   */
  async huntWellfound(): Promise<{ seen: number; added: number; inScope: number; note: string }> {
    const s = this.settings();
    const cdp = 'http://127.0.0.1:9222';
    const up = await fetch(`${cdp}/json/version`, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
    if (!up) return { seen: 0, added: 0, inScope: 0, note: 'AutoApply Chrome not running' };
    const browser = await chromium.connectOverCDP(cdp, { timeout: 20000 });
    const page = await browser.contexts()[0].newPage();
    try {
      let template: { url: string; headers: Record<string, string>; body: string } | null = null;
      page.on('request', (r) => {
        if (!template && /graphql/i.test(r.url()) && /JobSearchResultsX/.test(r.postData() || '')) {
          template = { url: r.url(), headers: r.headers(), body: r.postData() || '' };
        }
      });
      await page.goto('https://wellfound.com/jobs', { waitUntil: 'domcontentloaded', timeout: 45000 });
      for (let i = 0; i < 20 && !template; i++) await page.waitForTimeout(500);
      if (/\/login|\/signup/.test(page.url())) return { seen: 0, added: 0, inScope: 0, note: 'not logged in to Wellfound' };
      const t = template as { url: string; headers: Record<string, string>; body: string } | null;
      if (!t) return { seen: 0, added: 0, inScope: 0, note: 'Wellfound search request not seen (page changed?)' };
      const base = JSON.parse(t.body);
      const headers = Object.fromEntries(Object.entries(t.headers).filter(([h]) => !/^(content-length|host|cookie|:)/i.test(h)));
      const roles = Object.values(WELLFOUND_ROLE_TAGS);
      const searches = [
        { page: 1, locationTagIds: [] as string[], remoteCompanyLocationTagIds: [] as string[], roleTagIds: roles, jobTypes: ['full_time'], remotePreference: 'REMOTE_ONLY' },
        { page: 1, locationTagIds: [WELLFOUND_INDIA_TAG], remoteCompanyLocationTagIds: [] as string[], roleTagIds: roles, jobTypes: ['full_time'], remotePreference: 'REMOTE_OPEN' },
      ];
      const kept = new Map<string, { startup: any; job: any }>();
      let seen = 0;
      for (const f of searches) {
        for (let pg = 1; pg <= s.wellfoundMaxPages; pg++) {
          const body = JSON.stringify({ ...base, variables: { ...base.variables, filterConfigurationInput: { ...base.variables.filterConfigurationInput, ...f, page: pg } } });
          const res = await page.evaluate(
            async ({ url, headers, body }) => {
              const r = await fetch(url, { method: 'POST', headers, body, credentials: 'include' });
              return { status: r.status, text: await r.text() };
            },
            { url: t.url, headers, body },
          );
          let data: any;
          try {
            data = JSON.parse(res.text);
          } catch {
            throw new Error(`Wellfound search answered ${res.status} (not JSON)`);
          }
          if (data.errors?.length) throw new Error(`Wellfound search: ${String(data.errors[0].message).slice(0, 160)}`);
          for (const x of wellfoundListings(data)) {
            seen++;
            if (wellfoundKeep(x.job, s.wellfoundMaxDays)) kept.set(String(x.job.id), x);
          }
          if (!data.data?.talent?.jobSearchResults?.hasNextPage) break;
          await page.waitForTimeout(1500);
        }
      }
      const drafts: LeadDraft[] = [];
      for (const [id, x] of [...kept.entries()].slice(0, s.wellfoundMaxDetails)) {
        if (await this.repo.count({ where: { externalId: `wellfound:${id}` } })) continue;
        const html = await page
          .evaluate(async (u) => {
            const r = await fetch(u, { credentials: 'include' });
            return r.ok ? r.text() : '';
          }, `/jobs/${id}-${x.job.slug}`)
          .catch(() => '');
        drafts.push(fromWellfound(x.startup, x.job, html ? wellfoundDetailFromHtml(html, id) : null));
        await page.waitForTimeout(1000);
      }
      const r = await this.upsert(drafts);
      return { seen, ...r, note: `${kept.size} open to India` };
    } finally {
      await page.close().catch(() => {});
      // Leave the owner's Chrome running: only this client's connection goes.
      // (close() on a CDP-attached browser only disconnects; checked 2026-12-28, Chrome stayed up.)
      await browser.close().catch(() => {});
    }
  }

  /** Work at a Startup: replay the page's own Algolia query (engineering, full-time) and keep jobs open to the owner. */
  async huntWaas(): Promise<{ seen: number; added: number; inScope: number; note: string }> {
    const s = this.settings();
    const cdp = 'http://127.0.0.1:9222';
    const up = await fetch(`${cdp}/json/version`, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok).catch(() => false);
    if (!up) return { seen: 0, added: 0, inScope: 0, note: 'AutoApply Chrome not running' };
    const browser = await chromium.connectOverCDP(cdp, { timeout: 20000 });
    const page = await browser.contexts()[0].newPage();
    try {
      let template: { url: string; headers: Record<string, string>; body: string } | null = null;
      page.on('request', (r) => {
        if (!template && /algolia\.net\/1\/indexes/.test(r.url()) && /WaaSPublicCompanyJob/.test(r.postData() || '')) template = { url: r.url(), headers: r.headers(), body: r.postData() || '' };
      });
      await page.goto('https://www.workatastartup.com/companies?jobType=fulltime&role=eng&layout=list-compact&sortBy=created_desc', { waitUntil: 'domcontentloaded', timeout: 45000 });
      for (let i = 0; i < 20 && !template; i++) await page.waitForTimeout(500);
      if (/account\.ycombinator\.com|\/users\/sign_in/.test(page.url())) return { seen: 0, added: 0, inScope: 0, note: 'not logged in to Work at a Startup' };
      const t = template as { url: string; headers: Record<string, string>; body: string } | null;
      if (!t) return { seen: 0, added: 0, inScope: 0, note: 'job search request not seen (page changed?)' };
      const base = JSON.parse(t.body);
      const req = base.requests[0];
      const headers = Object.fromEntries(Object.entries(t.headers).filter(([h]) => !/^(content-length|host|cookie|:|origin|referer|user-agent)/i.test(h)));
      const drafts: LeadDraft[] = [];
      let seen = 0;
      for (let pg = 0; pg < s.waasMaxPages; pg++) {
        const params = new URLSearchParams(req.params);
        params.set('attributesToRetrieve', '["*"]');
        params.set('hitsPerPage', '100');
        params.set('page', String(pg));
        params.delete('distinct');
        const body = JSON.stringify({ ...base, requests: [{ ...req, params: params.toString() }] });
        const text = await page.evaluate(
          async ({ url, headers, body }) => {
            const r = await fetch(url, { method: 'POST', headers, body });
            return r.text();
          },
          { url: t.url, headers, body },
        );
        const r0 = JSON.parse(text)?.results?.[0];
        if (!r0) throw new Error(`Work at a Startup search: ${text.slice(0, 160)}`);
        for (const h of r0.hits || []) {
          seen++;
          if (waasKeep(h, s.waasMaxDays, s.maxMinYears)) drafts.push(fromWaas(h));
        }
        if (pg + 1 >= (r0.nbPages || 0)) break;
        await page.waitForTimeout(1000);
      }
      const r = await this.upsert(drafts);
      return { seen, ...r, note: `${drafts.length} open to you` };
    } finally {
      await page.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  }

  async huntHackerNews(): Promise<{ thread: string; seen: number; added: number; inScope: number }> {
    const s = await this.getJson('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=6');
    const thread = (s.hits || []).find((h: any) => /who is hiring/i.test(h.title || ''));
    if (!thread) return { thread: '', seen: 0, added: 0, inScope: 0 };
    const item = await this.getJson(`https://hn.algolia.com/api/v1/items/${thread.objectID}`);
    const comments = (item.children || []) as { id: number; text?: string; created_at?: string }[];
    const drafts = comments.map((c) => fromHnComment(c)).filter((d): d is LeadDraft => !!d);
    const r = await this.upsert(drafts);
    return { thread: thread.title, seen: comments.length, ...r };
  }

  /** XING: sitemaps -> postings naming our stack -> page data. Slow on purpose, so it runs beside the session. */
  async huntXing(): Promise<string> {
    if (this.xingRunning) return 'already running';
    this.xingRunning = true;
    try {
      const get = async (url: string) => {
        const res = await fetch(url, { headers: { 'user-agent': 'AutoApply contracts board' }, signal: AbortSignal.timeout(60000) });
        return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
      };
      const xml = async (url: string) => {
        const r = await get(url);
        if (r.status !== 200) throw new Error(`${r.status} from ${url}`);
        return (r.body[0] === 0x1f && r.body[1] === 0x8b ? gunzipSync(r.body) : r.body).toString('utf8');
      };
      let seen: Record<string, string> = {};
      try {
        seen = JSON.parse(fs.readFileSync(this.xingSeenPath, 'utf8'));
      } catch {
        /* first run */
      }
      const since = new Date(Date.now() - 14 * 86400000);
      const files = [...(await xml('https://www.xing.com/jobs/sitemap.xml.gz')).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
      const found: SitemapEntry[] = [];
      for (const f of files) found.push(...xingCandidates(await xml(f), since));
      const fresh = found.filter((c) => !seen[c.url]).sort((a, b) => b.lastmod.localeCompare(a.lastmod));
      const batch = fresh.slice(0, this.settings().xingMaxPages);
      const drafts: LeadDraft[] = [];
      let read = 0;
      for (const c of batch) {
        try {
          const r = await get(c.url);
          if (r.status === 403 || r.status === 429) throw new Error(`XING refused (${r.status}); stopping this run`);
          if (r.status === 200) {
            read++;
            const p = xingPosting(r.body.toString('utf8'));
            const d = p && fromXing(c.url, p);
            if (d) drafts.push(d);
          }
          if (r.status < 500) seen[c.url] = new Date().toISOString().slice(0, 10);
        } catch (err: any) {
          this.logger.warn(`XING: ${err.message}`);
          if (/refused/.test(err.message)) break;
        }
        await new Promise((res) => setTimeout(res, 1500));
      }
      const r = await this.upsert(drafts);
      const keep = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      fs.writeFileSync(this.xingSeenPath, JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([, d]) => d >= keep))));
      const summary = `XING: ${r.added} new (${r.inScope} in scope); ${read} live posting(s) read, ${fresh.length - batch.length} left for the next run`;
      this.update({ lastXingAt: new Date().toISOString(), lastXingSummary: summary });
      this.logger.log(summary);
      return summary;
    } finally {
      this.xingRunning = false;
    }
  }

  /** Session step: hunt when due (or always with force). */
  async hunt(force = false): Promise<string> {
    const s = this.settings();
    if (!s.enabled) return 'disabled';
    if (s.xing && (force || !s.lastXingAt || Date.now() - new Date(s.lastXingAt).getTime() > 20 * 3600000)) {
      void this.huntXing().catch((e) => this.logger.warn(`XING hunt failed: ${e.message}`));
    }
    if (!force && s.lastHuntAt && Date.now() - new Date(s.lastHuntAt).getTime() < s.everyHours * 3600000) return 'not due';
    if (this.hunting) return 'already hunting';
    this.hunting = true;
    try {
      const h = await this.huntHimalayas();
      const ft = s.himalayasFullTime ? await this.huntHimalayasFullTime() : null;
      const rb = s.remoteBoards !== false ? await this.huntRemoteBoards().catch((e) => ({ seen: 0, added: 0, inScope: 0, perSource: `failed: ${e.message}` })) : null;
      const wf = s.wellfound !== false ? await this.huntWellfound().catch((e) => ({ seen: 0, added: 0, inScope: 0, note: `failed: ${String(e.message).slice(0, 120)}` })) : null;
      const ws = s.waas !== false ? await this.huntWaas().catch((e) => ({ seen: 0, added: 0, inScope: 0, note: `failed: ${String(e.message).slice(0, 120)}` })) : null;
      const n = s.hackerNews ? await this.huntHackerNews().catch((e) => ({ thread: `failed: ${e.message}`, seen: 0, added: 0, inScope: 0 })) : null;
      const summary = `Himalayas: ${h.added} new (${h.inScope} in scope) of ${h.seen} contract listings${ft ? `; full-time remote: ${ft.added} new (${ft.inScope} in scope) of ${ft.seen}` : ''}${ws ? `; Work at a Startup: ${ws.added} new (${ws.inScope} in scope) of ${ws.seen} jobs, ${ws.note}` : ''}${wf ? `; Wellfound: ${wf.added} new (${wf.inScope} in scope) of ${wf.seen} listings, ${wf.note}` : ''}${rb ? `; international feeds: ${rb.added} new (${rb.inScope} in scope) of ${rb.seen} [${rb.perSource}]` : ''}${n ? `; Hacker News (${n.thread}): ${n.added} new (${n.inScope} in scope) of ${n.seen} posts` : ''}`;
      this.update({ lastHuntAt: new Date().toISOString(), lastHuntSummary: summary });
      this.logger.log(`Contracts hunt: ${summary}`);
      return summary;
    } finally {
      this.hunting = false;
    }
  }

  // ---------------------------------------------------------------- board

  async list(opts: { status?: string; q?: string; all?: boolean } = {}) {
    const qb = this.repo.createQueryBuilder('l').orderBy('l.inScope', 'DESC').addOrderBy("CASE l.tier WHEN 'A' THEN 0 WHEN 'B' THEN 1 WHEN 'C' THEN 2 ELSE 3 END", 'ASC').addOrderBy('l.score', 'DESC').addOrderBy('l.postedAt', 'DESC', 'NULLS LAST');
    if (opts.status && opts.status !== 'all') qb.andWhere('l.status = :s', { s: opts.status });
    else if (!opts.all) qb.andWhere("l.status <> 'skipped'");
    if (opts.q) qb.andWhere('(l.company ILIKE :q OR l.title ILIKE :q OR l.description ILIKE :q)', { q: `%${opts.q}%` });
    const rows = await qb.take(500).getMany();
    const engine = this.externalApply.status().records || [];
    // The engine finished an application: the board says so too.
    for (const r of rows) {
      const rec = engine.find((x: any) => x.leadId === `contract:${r.id}`);
      if (rec?.status === 'applied' && !['applied', 'interview', 'won', 'lost'].includes(r.status)) await this.patch(r.id, { status: 'applied' }).then((u) => Object.assign(r, u));
    }
    return rows.map((r) => {
      const rec = engine.find((x: any) => x.leadId === `contract:${r.id}`);
      return { ...r, description: r.description.slice(0, 1500), engine: rec ? { status: rec.status, error: rec.error, questions: (rec.questions || []).length } : null };
    });
  }

  async counts() {
    const rows = await this.repo.createQueryBuilder('l').select('l.status', 'status').addSelect('COUNT(*)', 'n').groupBy('l.status').getRawMany();
    const s = this.settings();
    return { byStatus: Object.fromEntries(rows.map((r) => [r.status, parseInt(r.n, 10)])), lastHuntAt: s.lastHuntAt, lastHuntSummary: s.lastHuntSummary, hunting: this.hunting, lastXingAt: s.lastXingAt, lastXingSummary: s.lastXingSummary, xingRunning: this.xingRunning };
  }

  async patch(id: string, body: Partial<Pick<ContractLead, 'status' | 'notes' | 'followUpAt' | 'resumeVariant' | 'applyUrl'>>) {
    const lead = await this.repo.findOne({ where: { id } });
    if (!lead) throw new NotFoundException('Lead not found');
    if (body.status && (CONTRACT_STATUSES as readonly string[]).includes(body.status)) {
      if (body.status === 'applied' && !lead.appliedAt) {
        lead.appliedAt = new Date();
        // Follow up after 4 working days unless the owner sets a date.
        if (!body.followUpAt) lead.followUpAt = new Date(Date.now() + 4 * 86400000);
      }
      lead.status = body.status;
    }
    if (body.notes !== undefined) lead.notes = body.notes;
    if (body.resumeVariant !== undefined) lead.resumeVariant = body.resumeVariant;
    if (body.applyUrl !== undefined) lead.applyUrl = body.applyUrl;
    if (body.followUpAt !== undefined) lead.followUpAt = body.followUpAt ? new Date(body.followUpAt as any) : null;
    return this.repo.save(lead);
  }

  async add(body: { company: string; title: string; url: string; pay?: string; eligibility?: string; description?: string }) {
    const r = await this.upsert([{ externalId: `manual:${body.url || `${body.company}:${body.title}`}`, source: /upwork/i.test(body.url) ? 'upwork' : 'manual', ...body }]);
    return r;
  }

  /** Hand a lead to the employer-site engine (its review-first rule and guardrails apply). */
  async sendToEngine(id: string) {
    const lead = await this.repo.findOne({ where: { id } });
    if (!lead) throw new NotFoundException('Lead not found');
    // The engine answers visa and location questions for India; a European employer's form needs the owner.
    if (lead.source === 'xing') throw new Error('XING leads are applied by hand: open the posting');
    const url = lead.applyUrl && /^https?:/.test(lead.applyUrl) ? lead.applyUrl : lead.url;
    if (!url || /news\.ycombinator\.com|upwork\.com/i.test(url)) throw new Error('No employer application page for this lead (Hacker News and Upwork leads are applied by hand)');
    const rec = this.externalApply.queueExternal({ leadId: `contract:${lead.id}`, company: lead.company, title: lead.title, url });
    if (lead.status === 'new') {
      lead.status = 'shortlisted';
      await this.repo.save(lead);
    }
    return rec;
  }

  // ---------------------------------------------------------------- the kit's templates

  /** Resume variants, proposals and playbooks from the Google Jobs kit (markdown). */
  templates(): { group: string; name: string; file: string; text: string }[] {
    const out: { group: string; name: string; file: string; text: string }[] = [];
    const dirs: [string, string][] = [
      ['Proposals', '04_Proposals_and_Cover_Letters'],
      ['Resume variants', '03_Tailored_Resumes'],
      ['Playbooks', ''],
    ];
    for (const [group, sub] of dirs) {
      const dir = path.join(this.kitDir, sub);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
        if (!sub && /^0[89]_|^README/i.test(f)) continue; // live leads are on the board; drafts are dated
        out.push({ group, name: f.replace(/\.md$/, '').replace(/^\d+_/, '').replace(/_/g, ' '), file: path.join(sub, f), text: fs.readFileSync(path.join(dir, f), 'utf8') });
      }
    }
    return out;
  }
}
