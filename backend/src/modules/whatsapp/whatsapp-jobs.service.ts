import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Job, JobPlatform } from '../../database/entities/job.entity';
import { EventsGateway } from '../../gateways/events.gateway';
import { HiristJudgeService } from '../hirist-judge/hirist-judge.service';
import { WhatsAppMessage, WhatsAppService } from './whatsapp.service';

export type WhatsAppLeadStatus = 'new' | 'imported' | 'applied' | 'dismissed';

/** A job post from a selected WhatsApp chat, judged on this laptop by the same rules as the LinkedIn/Hirist jobs. */
export interface WhatsAppLead {
  /** The WhatsApp message id. */
  id: string;
  chatJid: string;
  chatName: string;
  sender: string;
  /** Unix seconds the post was sent. */
  at: number;
  text: string;
  title: string;
  company: string;
  experience: string;
  location: string;
  links: string[];
  linkedinJobIds: string[];
  emails: string[];
  inScope: boolean;
  score: number;
  matched: string[];
  summary: string;
  status: WhatsAppLeadStatus;
  /** Database ids of the LinkedIn jobs created from this post (they go through the normal pipeline). */
  importedJobIds: string[];
  seenAt: string;
}

const ROLE_RE = /\b(engineer|developer|sde|swe|programmer|architect|full[- ]?stack|back[- ]?end|front[- ]?end|devops|data scientist|ml|ai|intern|tech lead|lead)\b/i;
const LINK_RE = /https?:\/\/[^\s<>"')]+/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/**
 * WhatsApp job groups as a job source. Every message stored for a selected chat that reads like a job post becomes
 * a lead: role, company, experience, links, a verdict from the local rules judge. LinkedIn job links become job
 * stubs (source "whatsapp") that the email-alert detail pass opens and the local judge / Autopilot then handle like
 * any LinkedIn job. Other links stay leads for the owner to open. Nothing is sent to WhatsApp.
 */
@Injectable()
export class WhatsAppJobsService implements OnModuleInit {
  private readonly logger = new Logger(WhatsAppJobsService.name);
  private readonly leadsPath = path.resolve(process.cwd(), 'data', 'whatsapp-leads.json');
  private leads: WhatsAppLead[] = [];

  constructor(
    private readonly whatsapp: WhatsAppService,
    private readonly rules: HiristJudgeService,
    private readonly eventsGateway: EventsGateway,
    @InjectRepository(Job) private readonly jobRepo: Repository<Job>,
  ) {}

  onModuleInit() {
    try {
      this.leads = JSON.parse(fs.readFileSync(this.leadsPath, 'utf8'));
    } catch {
      this.leads = [];
    }
    this.whatsapp.onMessages((msgs) => this.take(msgs).catch((e) => this.logger.warn(`WhatsApp leads: ${e.message}`)));
    // Messages stored before this service existed (or while it was down).
    setTimeout(() => this.take(this.whatsapp.storedMessages()).catch((e) => this.logger.warn(`WhatsApp leads: ${e.message}`)), 3000);
  }

  list(opts: { status?: string; inScope?: boolean } = {}) {
    return this.leads
      .filter((l) => (!opts.status ? l.status !== 'dismissed' : opts.status === 'all' || l.status === opts.status) && (!opts.inScope || l.inScope))
      .sort((a, b) => b.at - a.at);
  }

  summary() {
    const live = this.leads.filter((l) => l.status !== 'dismissed');
    return {
      total: live.length,
      inScope: live.filter((l) => l.inScope).length,
      new: live.filter((l) => l.status === 'new' && l.inScope).length,
      imported: live.filter((l) => l.status === 'imported').length,
      applied: live.filter((l) => l.status === 'applied').length,
    };
  }

  setStatus(id: string, status: WhatsAppLeadStatus) {
    const lead = this.leads.find((l) => l.id === id);
    if (!lead) throw new Error('Lead not found');
    lead.status = status;
    this.save();
    return lead;
  }

  /** Re-judge every lead (after the judge's keyword lists change) and re-read every stored message. */
  async rebuild() {
    const before = this.leads.length;
    for (const l of this.leads) Object.assign(l, this.verdict(l.title, l.text));
    await this.take(this.whatsapp.storedMessages());
    this.save();
    return { leads: this.leads.length, added: this.leads.length - before, ...this.summary() };
  }

  // ---------------------------------------------------------------- internals

  private async take(msgs: WhatsAppMessage[]) {
    const known = new Set(this.leads.map((l) => l.id));
    const added: WhatsAppLead[] = [];
    for (const m of msgs) {
      if (known.has(m.id) || m.fromMe || !this.isJobPost(m)) continue;
      const lead = this.parse(m);
      // The same post forwarded again (or to two groups): keep the first.
      if (this.leads.some((l) => this.bodyKey(l.text) === this.bodyKey(lead.text))) continue;
      lead.importedJobIds = await this.importLinkedIn(lead);
      if (lead.importedJobIds.length) lead.status = 'imported';
      this.leads.push(lead);
      known.add(lead.id);
      added.push(lead);
    }
    if (!added.length) return;
    this.save();
    const fit = added.filter((l) => l.inScope);
    this.logger.log(`WhatsApp: ${added.length} job post(s) read, ${fit.length} in scope, ${added.reduce((n, l) => n + l.importedJobIds.length, 0)} LinkedIn job(s) queued`);
    this.eventsGateway.server?.emit('whatsapp:leads', this.summary());
  }

  private isJobPost(m: WhatsAppMessage): boolean {
    if (m.text.length < 40 || m.text.startsWith('[')) return false;
    return ROLE_RE.test(m.text) && (m.hiring.length > 0 || m.links.length > 0 || !!m.text.match(EMAIL_RE) || /\b(apply|hiring|opening|position|role|exp(?:erience)?|ctc|lpa|remote)\b/i.test(m.text));
  }

  private parse(m: WhatsAppMessage): WhatsAppLead {
    const text = m.text;
    const lines = text.split(/\r?\n/).map((l) => l.replace(/[*_~]/g, '').trim()).filter(Boolean);
    const field = (re: RegExp) => {
      for (const l of lines) {
        const hit = l.match(re);
        if (hit?.[1]) return hit[1].replace(/^[\s:\-–|]+/, '').trim().slice(0, 120);
      }
      return '';
    };
    const title =
      field(/^(?:[^\w]*)(?:role|position|job title|title|designation|opening|hiring for)\s*[:\-–]\s*(.+)$/i) ||
      field(/\bhiring\s+(?:for\s+)?(?:an?\s+)?(.{4,80}?(?:engineer|developer|sde[\s-]*\d*|architect|lead|intern)s?)\b/i) ||
      (lines.find((l) => ROLE_RE.test(l) && l.length <= 120 && !/https?:/.test(l)) || '').replace(/^[^\w]+/, '').slice(0, 120);
    const company =
      field(/^(?:[^\w]*)(?:company|organisation|organization|client|employer)\s*(?:name)?\s*[:\-–]\s*(.+)$/i) ||
      field(/\b(?:at|@)\s+([A-Z][\w&.\- ]{1,40}?)(?:\s+(?:is|are|for|-|–|\|)|[,.!]|$)/);
    const experience = field(/\b(?:exp(?:erience)?|yoe)\s*(?:required|req)?\s*[:\-–]?\s*(\d+\s*(?:\+|-|–|to)?\s*\d*\s*(?:years?|yrs?)?)/i) || field(/\b(\d+\s*(?:-|–|to)\s*\d+\s*(?:years?|yrs?))\b/i);
    const location = field(/^(?:[^\w]*)(?:location|work mode|mode|job type)\s*[:\-–]\s*(.+)$/i) || (/\bremote\b/i.test(text) ? 'Remote' : '');
    const links = Array.from(new Set(text.match(LINK_RE) || [])).slice(0, 10);
    const linkedinJobIds = Array.from(
      new Set(
        links
          .map((l) => l.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?\s]*-)?(\d{6,})/i)?.[1] || l.match(/linkedin\.com\/jobs\/.*[?&]currentJobId=(\d{6,})/i)?.[1])
          .filter((x): x is string => !!x),
      ),
    );
    const emails = Array.from(new Set((text.match(EMAIL_RE) || []).map((e) => e.toLowerCase())));
    return {
      id: m.id,
      chatJid: m.chatJid,
      chatName: this.whatsapp.chatName(m.chatJid),
      sender: m.sender,
      at: m.at,
      text,
      title: title || 'Job post',
      company,
      experience,
      location,
      links,
      linkedinJobIds,
      emails,
      ...this.verdict(title, text),
      status: 'new',
      importedJobIds: [],
      seenAt: new Date().toISOString(),
    };
  }

  private verdict(title: string, text: string) {
    const v = this.rules.judge(title, text);
    // The judge words its verdict for Hirist; say it in terms of the owner's profile here.
    const summary = v.summary
      .replace(/ for Hirist/g, '')
      .replace(/\s*Judged by the internal rules[^.]*\.( no Claude Desktop assessment\.)?/, '')
      .replace(/;\s*no Claude Desktop assessment\.?/, '.')
      .replace(/^In scope/, 'Matches your profile')
      .replace(/^Out of scope/, 'Outside your profile');
    return { inScope: v.inScope, score: v.score, matched: v.matched, summary };
  }

  /** LinkedIn job links become job stubs; the email-alert detail pass fills them in from the LinkedIn app. */
  private async importLinkedIn(lead: WhatsAppLead): Promise<string[]> {
    const ids: string[] = [];
    for (const id of lead.linkedinJobIds) {
      const url = `https://www.linkedin.com/jobs/view/${id}/`;
      try {
        const existing = await this.jobRepo.findOne({ where: [{ linkedinJobId: id }, { url }] });
        if (existing) {
          ids.push(existing.id);
          continue;
        }
        const job = await this.jobRepo.save(
          this.jobRepo.create({
            url,
            applyUrl: url,
            linkedinJobId: id,
            platform: JobPlatform.LINKEDIN,
            source: 'whatsapp',
            title: lead.title !== 'Job post' ? lead.title : 'Job from WhatsApp',
            company: lead.company || 'Unknown Company',
            location: lead.location || '',
            jdText: '',
            isEasyApply: false,
            preScoreReasons: [`Posted in WhatsApp group ${lead.chatName}; details not loaded yet`],
          }),
        );
        ids.push(job.id);
      } catch (err: any) {
        this.logger.warn(`WhatsApp: could not queue LinkedIn job ${id}: ${err.message}`);
      }
    }
    return ids;
  }

  private bodyKey(text: string) {
    return text.toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 200);
  }

  private save() {
    // Keep the newest 2000 posts.
    if (this.leads.length > 2000) this.leads = this.leads.sort((a, b) => b.at - a.at).slice(0, 2000);
    fs.mkdirSync(path.dirname(this.leadsPath), { recursive: true });
    const tmp = `${this.leadsPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.leads, null, 1));
    fs.renameSync(tmp, this.leadsPath);
  }
}
