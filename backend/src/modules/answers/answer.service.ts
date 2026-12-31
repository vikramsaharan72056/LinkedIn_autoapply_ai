import { Injectable, Logger } from '@nestjs/common';
import { loadWorkHistory, matchEntry, monthName, tenure, type WorkEntry } from './work-history';
import * as fs from 'fs';
import * as path from 'path';
import { SettingsService, ProfileSettings } from '../settings/settings.service';
import { AiService } from '../ai/ai.service';
import { Job } from '../../database/entities/job.entity';
import { Application, AnswerSource, ScreeningAnswer } from '../../database/entities/application.entity';
import { bestMatch, pickOption, declineOption, extractSkillFromLabel, normalizeQuestion, isPlaceholderOption } from './answer-matching';
import { isCurrentCtcQuestion, SKIP_OPTIONAL, isGradeQuestion, isLocationQuestion, isNoticeQuestion, isPayQuestion, isProductionUsersQuestion, availabilityKind, rejectAnswer, rejectForBank, isHiringCompanyEmploymentQuestion } from './answer-guard';
import { fitsQuestionKind, isFormatOnlyRejection, isGroundedSource, reshapePrompt, rewriteIsGrounded, templateReshape } from './answer-reshape';
import { isAbroad, needsVisaForJob, offersVisaSponsorship } from '../local-judge/remote-abroad';
import { JobLocation, locationForJob, zoneOf } from './job-location';

export type FieldType = 'text' | 'number' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'typeahead' | 'date' | 'file';

export interface FieldSpec {
  label: string;
  /** Where the field sits: section heading, group label and the other filled values of the same card (e.g. "Work experience | From | Company: ASVINFOMEDIA; Title: Full Stack Developer"). */
  context?: string;
  type: FieldType;
  options?: string[];
  required?: boolean;
  placeholder?: string;
  /** Validation error LinkedIn showed for the previous value, if retrying. */
  errorHint?: string;
  previousValue?: string;
  /** maxlength attribute of the control, when present. */
  maxLength?: number;
}

export interface ResolvedAnswer {
  answer: string;
  source: AnswerSource;
  confidence: number;
  note?: string;
}

export interface BankEntry {
  key: string;
  question: string;
  answer: string;
  options?: string[];
  source: AnswerSource;
  updatedAt: string;
  uses: number;
}

const DEMOGRAPHIC = /gender|race|ethnic|veteran|disabilit|sexual orientation|pronoun|caste|religion/i;
/** Questions whose answer depends on where the job is (see job-location.ts). */
const LOCATION_Q = /relocat|commut|on-?site|in-?office|hybrid|work from (the |our )?office|\blocated\b|based (in|out of)|resid|living in|live in|staying in|current (city|location)|preferred (job |work )?location|location preference|where (are you|do you) (based|live|located|reside|stay)|^\s*(city|location|current location)\s*\*?\s*$/i;

/**
 * Decides what to type into every Easy Apply field.
 *
 * Resolution order:
 *  1. answers Claude produced in the assessment for this job
 *  2. the persistent answer bank (backend/data/answer-bank.json)
 *  3. deterministic profile heuristics (phone, email, city, years, CTC, notice ...)
 *  4. Claude, with the job description, tailored resume, profile and allowed options
 *  5. a conservative default, flagged with low confidence
 */
@Injectable()
export class AnswerService {
  private readonly logger = new Logger(AnswerService.name);
  private readonly bankPath = path.resolve(process.cwd(), 'data', 'answer-bank.json');
  private bank: BankEntry[] | null = null;

  constructor(
    private readonly settingsService: SettingsService,
    private readonly aiService: AiService,
  ) {}

  // -------------------------------------------------------------------
  // Answer bank persistence
  // -------------------------------------------------------------------

  /** Modification time of the bank file when we last read or wrote it; another process may have written since. */
  private bankMtime = 0;
  private bankCheckedAt = 0;

  private bankFileMtime(): number {
    try {
      return fs.existsSync(this.bankPath) ? fs.statSync(this.bankPath).mtimeMs : 0;
    } catch {
      return 0;
    }
  }

  /**
   * The LinkedIn/core process and the Hirist worker share this file. When the file changed under us, fold the
   * entries from disk into ours (by key, the newer `updatedAt` wins) instead of overwriting the other's answers.
   */
  private syncFromDisk(): void {
    const mtime = this.bankFileMtime();
    if (!this.bank || mtime === this.bankMtime) return;
    try {
      const disk: BankEntry[] = JSON.parse(fs.readFileSync(this.bankPath, 'utf-8')).entries || [];
      const byKey = new Map(this.bank.map((e) => [e.key, e]));
      for (const d of disk) {
        const mine = byKey.get(d.key);
        if (!mine) byKey.set(d.key, d);
        else if ((d.updatedAt || '') > (mine.updatedAt || '')) byKey.set(d.key, { ...d, uses: Math.max(d.uses || 0, mine.uses || 0) });
      }
      this.bank = Array.from(byKey.values());
      this.bankMtime = mtime;
    } catch (err: any) {
      this.logger.warn(`Answer bank changed on disk but could not be merged: ${err.message}`);
    }
  }

  /**
   * Guardrail 2026-11-10: entries that fail answer-guard (junk like "on", an email for an essay, stale notice /
   * location / pay answers the profile owns) are dropped whenever the bank is read, in both processes, so neither
   * can merge them back.
   */
  private purge(): void {
    if (!this.bank) return;
    const before = this.bank.length;
    const dropped: string[] = [];
    this.bank = this.bank.filter((e) => {
      const why = e.answer ? rejectForBank(e.question, e.answer, (e as any).source) : null;
      if (why) dropped.push(`"${e.question.slice(0, 50)}" -> "${String(e.answer).slice(0, 30)}" (${why})`);
      return !why;
    });
    if (this.bank.length !== before) {
      this.logger.warn(`Answer bank: dropped ${before - this.bank.length} entr${before - this.bank.length === 1 ? 'y' : 'ies'} failing the guardrails: ${dropped.slice(0, 8).join('; ')}${dropped.length > 8 ? '; ...' : ''}`);
      this.purged.push(...dropped);
      fs.writeFileSync(this.bankPath, JSON.stringify({ entries: this.bank }, null, 2), 'utf-8');
      this.bankMtime = this.bankFileMtime();
    }
  }

  /** What the guardrails removed from the bank since start (for the purge endpoint). */
  readonly purged: string[] = [];

  purgeNow(): string[] {
    this.loadBank();
    this.purge();
    return this.purged;
  }

  private loadBank(): BankEntry[] {
    if (this.bank) {
      // Pick up what the other process remembered (checked at most every few seconds).
      if (Date.now() - this.bankCheckedAt > 5000) {
        this.bankCheckedAt = Date.now();
        this.syncFromDisk();
        this.purge();
      }
      return this.bank;
    }
    try {
      if (fs.existsSync(this.bankPath)) {
        this.bank = JSON.parse(fs.readFileSync(this.bankPath, 'utf-8')).entries || [];
        this.bankMtime = this.bankFileMtime();
      } else {
        this.bank = [];
      }
    } catch (err: any) {
      this.logger.warn(`Answer bank unreadable, starting fresh: ${err.message}`);
      this.bank = [];
    }
    this.purge();
    return this.bank!;
  }

  private saveBank(): void {
    fs.mkdirSync(path.dirname(this.bankPath), { recursive: true });
    this.syncFromDisk();
    fs.writeFileSync(this.bankPath, JSON.stringify({ entries: this.loadBank() }, null, 2), 'utf-8');
    this.bankMtime = this.bankFileMtime();
  }

  remember(question: string, answer: string, source: AnswerSource, opts: { options?: string[]; jobSpecific?: boolean } = {}): void {
    if (!question || !answer) return;
    if (opts.jobSpecific) return;
    // Guardrail: never learn an answer that fails the checks (the bank fed its own mistakes back before).
    const bad = (opts.options || []).length ? null : rejectForBank(question, answer, source);
    if (bad) {
      this.logger.warn(`Not remembering "${question.slice(0, 60)}" -> "${answer.slice(0, 40)}": ${bad}`);
      return;
    }
    // A calendar year stored for "how many years" poisons every similar question later (it spread to 18 entries once).
    if (AnswerService.isYearsQuestion(question)) {
      const y = AnswerService.yearsFromText(answer);
      if (y === null || y > 40) {
        this.logger.warn(`Not remembering "${question.slice(0, 60)}" -> "${answer}": not a plausible number of years`);
        return;
      }
    }
    // Employer-card fields (Year, Month, Title, Company...) depend on which card they sit in: never generic answers.
    if (/^\s*(year|month|from|to|start( date)?|end( date)?|title|job title|company|company name|location|description)\s*$/i.test(question)) return;
    const key = normalizeQuestion(question);
    if (!key) return;
    const bank = this.loadBank();
    const existing = bank.find((e) => e.key === key);
    if (existing) {
      // User and assessment answers override model guesses; never downgrade.
      const rank: Record<string, number> = { user: 4, assessment: 3, profile: 3, 'answer-bank': 2, claude: 1, default: 0, unanswered: -1 };
      if ((rank[source] ?? 0) >= (rank[existing.source] ?? 0)) {
        existing.answer = answer;
        existing.source = source;
        existing.options = opts.options || existing.options;
        existing.updatedAt = new Date().toISOString();
      }
      existing.uses++;
    } else {
      bank.push({ key, question, answer, options: opts.options, source, updatedAt: new Date().toISOString(), uses: 1 });
    }
    this.saveBank();
  }

  /**
   * A question the owner did not answer in time (or that nothing could answer): keep it in the bank
   * with an empty answer so it shows on the Profile page as "needs your answer" and is reused once filled.
   */
  rememberUnanswered(question: string, options?: string[]): void {
    const key = normalizeQuestion(question || '');
    if (!key) return;
    const bank = this.loadBank();
    if (bank.some((e) => e.key === key)) return;
    bank.push({ key, question: question.trim(), answer: '', options: options && options.length ? options : undefined, source: 'unanswered', updatedAt: new Date().toISOString(), uses: 0 });
    this.bank = bank;
    this.saveBank();
  }

  forget(question: string): void {
    const key = normalizeQuestion(question);
    this.bank = this.loadBank().filter((e) => e.key !== key);
    this.saveBank();
  }

  listBank(): BankEntry[] {
    // Questions still waiting for an answer first, then by how often an entry was used.
    return [...this.loadBank()].sort((a, b) => (a.answer ? 1 : 0) - (b.answer ? 1 : 0) || b.uses - a.uses);
  }

  /** question -> answer map for prompts / MCP. */
  exportBank(limit = 200): Record<string, string> {
    const out: Record<string, string> = {};
    for (const e of this.listBank().filter((x) => !!x.answer).slice(0, limit)) out[e.question] = e.answer;
    return out;
  }

  // -------------------------------------------------------------------
  // Resolution
  // -------------------------------------------------------------------

  /** User rule (2026-10-05): never call the Anthropic API; unknown answers are asked on the board instead. */
  private static readonly USE_CLAUDE_API_FOR_ANSWERS = false;

  /** Does Master_Resume.txt state this figure ("73.4", "73")? Used for owner-given facts such as the BA grade. */
  private masterStates(answer: string): boolean {
    const n = String(answer || '').match(/\d+(\.\d+)?/)?.[0];
    if (!n) return false;
    try {
      const file = path.resolve(process.cwd(), this.settingsService.getRaw().assessment.masterResumePath);
      const text = fs.readFileSync(file.replace(/\.pdf$/i, '.txt'), 'utf8');
      // "73" matches "73.4%" (a whole-number box), "73.4" matches "73.4%".
      const esc = n.replace('.', '\\.');
      return new RegExp(`(^|[^\\d.])${esc}(\\.\\d+)?\\s*%`).test(text);
    } catch {
      return false;
    }
  }

  async resolve(field: FieldSpec, ctx: { job: Job; application: Application }): Promise<ResolvedAnswer> {
    const label = field.label || '';
    const options = (field.options || []).filter((o) => !isPlaceholderOption(o));
    // Every candidate passes the guardrails (answer-guard.ts) before it can be typed: what the answer is has to fit
    // what the question asks, whatever the source's confidence.
    // Owner 2026-12-31: a known fact rejected only for its form is kept here and re-worded by the AI layer below.
    let formatRejected: ResolvedAnswer | null = null;
    const constrain = (r: ResolvedAnswer | null): ResolvedAnswer | null => {
      const c = r ? this.constrain(field, options, r) : null;
      if (!c || !c.answer) return c;
      let why = rejectAnswer({ label, type: field.type, options }, c.answer, c.source);
      // A grade the master resume states (the owner added it) is a fact, whichever source typed it.
      if (why && isGradeQuestion(label) && this.masterStates(c.answer)) why = null;
      if (why) {
        this.logger.warn(`Guardrail rejected ${c.source} answer for "${label.slice(0, 70)}": "${c.answer.slice(0, 40)}" (${why})`);
        // if (!formatRejected && isFormatOnlyRejection(why) && isGroundedSource(c.source)) formatRejected = c;
        // Keep the candidate that answers this kind of question (notice: "Immediately available", not a job's dates).
        if (isFormatOnlyRejection(why) && isGroundedSource(c.source) && fitsQuestionKind(label, c.answer) && (!formatRejected || !fitsQuestionKind(label, formatRejected.answer, true))) formatRejected = c;
        return null;
      }
      return c;
    };

    // Owner rule 2026-11-25: the current CTC only when the form requires it (an optional box stays blank so a low
    // current salary never anchors the offer). Unknown required-ness (undefined) still fills.
    if (field.required === false && isCurrentCtcQuestion(label)) {
      return { answer: '', source: 'profile', confidence: 1, note: SKIP_OPTIONAL };
    }

    // 2026-12-31 JDE Peet's: a lone "I consent" privacy box matched a longer remembered consent question (answer "16")
    // and went in unticked, so the step failed "This field is required". A single consent / agree / privacy box is the
    // profile's (ticked), ahead of remembered and model answers; marketing opt-ins are left to the rules below.
    if (field.type === 'checkbox' && /\b(consent|agree|acknowledge|declare|certify|privacy)\b/i.test(label) && !/newsletter|marketing|promotional|sign me up|future (job )?opportunit|periodic communications/i.test(label)) {
      const c = constrain(this.fromProfile(field, options));
      if (c?.answer) return c;
    }

    // Owner incident 2026-12-31: "Are you currently employed at JDE Peet's or any of their affiliates?" got Yes from the
    // profile and the assessment (DAZN 2026-11-10 was submitted that way). Working for the hiring company is No unless
    // that company is one of the owner's employers in the master work history. Ahead of every source.
    if (isHiringCompanyEmploymentQuestion(label, ctx.job?.company)) {
      const own = loadWorkHistory(this.settingsService.getRaw().assessment.masterResumePath)
        .map((e) => (e.company || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).find((w) => w.length >= 3) || '')
        .filter(Boolean);
      const lab = label.toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
      if (!own.some((w) => new RegExp(`\\b${w}\\b`).test(lab))) {
        const no = options.length ? pickOption(options, 'No') || options.find((o) => /^no\b/i.test(o.trim())) || '' : field.type === 'textarea' ? 'No. I have never worked for this company or any of its affiliates.' : 'No';
        if (no) return { answer: no, source: 'profile', confidence: 0.98, note: 'not employed by the hiring company' };
      }
    }

    // Demographic / EEO questions: decline when possible.
    if (DEMOGRAPHIC.test(label) && options.length) {
      const d = declineOption(options);
      if (d) return { answer: d, source: 'profile', confidence: 0.9 };
    }

    // Owner rule 2026-11-20: available anywhere in India (relocation / on-site), remote from anywhere, any time zone.
    // Ahead of remembered answers so an old "No" can never win; "where do you live now" questions are left alone.
    const avail = availabilityKind(label);
    // Owner rule 2026-12-07: outside India only work-from-home, so relocating to or working on-site in a foreign place is No.
    // Owner rule 2026-12-28: when this job's posting says the employer sponsors the visa, relocating there is Yes.
    const sponsoredAbroad = isAbroad(`${label} ${ctx.job?.location || ''}`) && offersVisaSponsorship(ctx.job?.jdText);
    if (avail === 'relocate' && isAbroad(label) && !sponsoredAbroad) {
      const c = constrain({ answer: options.length ? pickOption(options, 'No') || '' : field.type === 'textarea' ? 'No. Outside India I am available for remote work only.' : 'No', source: 'profile', confidence: 0.95 });
      if (c?.answer) return c;
    }
    if (avail) {
      const TEXT: Record<string, string> = {
        timezone: 'Yes. I am comfortable working in any time zone, including full US, UK/European or Australian hours, night shifts and rotational shifts.',
        remote: 'Yes. I am open to remote work from anywhere in the world, in any time zone.',
        relocate: sponsoredAbroad
          ? 'Yes. I am willing to relocate for this role with the visa sponsorship it offers.'
          : 'Yes. I am available to work anywhere in India and ready to relocate or work on-site in any city.',
      };
      const yes = options.length ? options.find((o) => /^(yes|i am|i can|i'm|absolutely|sure|open|willing|flexible|any|ready)/i.test(o.trim()) && !/\bnot\b|^no\b/i.test(o)) || pickOption(options, 'Yes') : null;
      const short = field.type === 'checkbox' || (field.maxLength ?? 999) < 40 || /^(are|do|would|will|can|could|is|have)\b/i.test(label.trim());
      const answer = options.length ? yes : short ? 'Yes' : TEXT[avail];
      const c = answer ? constrain({ answer, source: 'profile', confidence: 0.95 }) : null;
      if (c) return c;
    }

    // Owner rule 2026-11-20: shipped to production with real users -> Yes (medical bill negotiation platform at
    // Brainerhub, app.veltora.tech). Free text gets the canned answer built from the master resume's facts.
    if (isProductionUsersQuestion(label)) {
      const p = this.settingsService.getProfile();
      const text =
        p.cannedAnswers?.production_users ||
        'Yes. I have shipped two products to production that real users rely on: the AI medical bill negotiation platform I built at Brainerhub (1,000+ users, 10,000+ bills analysed), and app.veltora.tech, our own AI YouTube content automation SaaS, which I build and run in production on AWS.';
      const answer = options.length ? pickOption(options, 'Yes') : field.type === 'checkbox' ? 'Yes' : /^(do|does|did|have|has|are|is|was|were|can)\b/i.test(label.trim()) && (field.maxLength ?? 999) < 40 ? 'Yes' : text;
      const c = answer ? constrain({ answer, source: 'profile', confidence: 0.95 }) : null;
      if (c) return c;
    }

    // Policy questions (visa / work authorisation): the profile is authoritative. A wrong remembered
    // or assessment answer must never override it (23 forms once went out with "needs sponsorship: Yes").
    if (/sponsor|visa|work (permit|authori[sz]ation)|authori[sz]ed to work|right to work|eligible to work|legally (authori[sz]ed|allowed|eligible)/i.test(label) && needsVisaForJob(ctx.job)) {
      const v = visaAnswerForSponsoredJob(label, field, options);
      const c = v ? constrain(v) : null;
      if (c?.answer) return c;
    }
    if (/sponsor|visa|work (permit|authori[sz]ation)/i.test(label)) {
      const fromProfile = constrain(this.fromProfile(field, options));
      if (fromProfile) return fromProfile;
    }

    const fromHistory = constrain(this.fromWorkHistory(field, options));
    if (fromHistory) return fromHistory;

    // Notice period and pay are the owner's facts (profile): answered before any remembered or model answer.
    if (isNoticeQuestion(label) || isPayQuestion(label)) {
      const own = constrain(this.fromProfile(field, options, locationForJob(ctx.job?.location)));
      if (own) return own;
    }
    // Years of experience are the owner's facts too (2026-11-20: remembered "3" kept winning after the profile
    // reached 4). The owner's own answer first, then the profile when it knows the skill or the question is overall.
    if (AnswerService.isYearsQuestion(label) && !field.errorHint) {
      const mine = (ctx.application.screeningQA || []).find((q) => q.source === 'user' && q.question.trim().toLowerCase() === label.trim().toLowerCase());
      const fromMe = mine?.answer ? constrain({ answer: String(mine.answer), source: 'user', confidence: 1 }) : null;
      if (fromMe) return fromMe;
      const p = this.settingsService.getProfile();
      const skill = extractSkillFromLabel(field.label);
      const knows = AnswerService.isTenureQuestion(label) || (skill ? this.yearsForSkill(skill, p) !== null : true);
      if (knows) {
        const own = constrain(this.fromProfile(field, options, locationForJob(ctx.job?.location)));
        if (own) return own;
      }
    }

    // Location depends on the job (owner rule 2026-11-09, job-location.ts): answered from the rule before any
    // remembered answer, which was given for some other job's city.
    const loc = locationForJob(ctx.job?.location);
    if (LOCATION_Q.test(label) || isLocationQuestion(label)) {
      const byJob = constrain(this.fromProfile(field, options, loc));
      if (byJob) return byJob;
    }

    // Retry after a validation error: the owner's own answer still comes first, reshaped for the box
    // (2026-11-13: "73.4" was rejected by a whole-number field, and the retry then skipped the owner's answer).
    if (field.errorHint) {
      const own = (ctx.application.screeningQA || []).find((q) => q.source === 'user' && q.question.trim().toLowerCase() === label.trim().toLowerCase());
      if (own?.answer) {
        let v = String(own.answer).trim();
        if (/^\d+\.\d+$/.test(v) && (!field.previousValue || field.previousValue.trim() === v)) v = String(Math.floor(Number(v)));
        const c = constrain({ answer: v, source: 'user', confidence: 1 });
        if (c?.answer && c.answer !== (field.previousValue || '').trim()) return c;
      }
    }

    if (!field.errorHint) {
      const fromAssessment = constrain(this.fromAssessment(label, ctx.application.screeningQA || []));
      if (fromAssessment) return fromAssessment;

      const fromBank = constrain(this.fromBank(label, options));
      if (fromBank) return fromBank;

      const fromProfile = constrain(this.fromProfile(field, options, loc));
      if (fromProfile) return fromProfile;
    }

    // Owner 2026-12-31: the fact is known but did not fit the field (PDI Technologies: "Immediately available" in a
    // notice-period textarea went to the owner's phone). The AI layer re-words the fact for the field; no new facts.
    if (formatRejected) {
      const reshaped = await this.reshape(field, options, formatRejected);
      if (reshaped) return reshaped;
    }

    // Owner rule 2026-10-31: new questions go to the local model on this laptop (Ollama); the Anthropic API only when chosen.
    if (this.aiService.isLocal() || (AnswerService.USE_CLAUDE_API_FOR_ANSWERS && this.aiService.isConfigured())) {
      try {
        const ai = constrain(await this.fromClaude(field, options, ctx));
        if (ai && ai.answer) {
          this.remember(label, ai.answer, ai.source, { options, jobSpecific: this.looksJobSpecific(label) });
          return ai;
        }
      } catch (err: any) {
        this.logger.warn(`Model answer failed for "${label}": ${err.message}`);
      }
    }

    // When retrying after a validation error without AI, fall back to profile heuristics.
    if (field.errorHint) {
      const fromProfile = constrain(this.fromProfile({ ...field, errorHint: undefined }, options, loc));
      if (fromProfile) return fromProfile;
    }
    // Free-text "message to the hirer" boxes: reuse Claude's recruiter message or cover letter
    // from the assessment when no model call is possible.
    const genericPitch = /message|cover letter|why (do|are|would|should) you|about yourself|tell us about yourself|introduce yourself|summary|additional (information|comments?)|anything else|note to (the )?(hiring|recruiter)/i.test(field.label);
    const specificQuestion = /\b(describe|explain|elaborate|share|walk (us|me) through)\b.*\b(experience|project|work|built|worked|responsible|challenge|example)\b/i.test(field.label);
    if ((field.type === 'textarea' || field.type === 'text') && genericPitch && !specificQuestion) {
      const a = (ctx.job as any)?.assessment || {};
      const text: string = (a.recruiterMessage || ctx.application.coverLetter || a.coverLetter || '').trim();
      if (text) {
        const limit = field.maxLength && field.maxLength > 20 ? field.maxLength : 400;
        const cut = text.length > limit ? text.slice(0, limit - 1).replace(/\s+\S*$/, '').trim() : text;
        return { answer: cut, source: 'assessment', confidence: 0.7, note: 'Reused assessment text' };
      }
    }
    return this.defaultAnswer(field, options);
  }

  private looksJobSpecific(label: string): boolean {
    return /why (do you want|are you interested)|this (role|position|company)|cover letter|tell us about/i.test(label);
  }

  private fromAssessment(label: string, qa: ScreeningAnswer[]): ResolvedAnswer | null {
    const m = bestMatch(
      label,
      qa.filter((q) => q.answer).map((q) => ({ question: q.question, value: q })),
      0.6,
    );
    if (!m) return null;
    return { answer: m.value.answer, source: 'assessment', confidence: Math.min(0.95, 0.6 + m.score * 0.35) };
  }

  private fromBank(label: string, options: string[]): ResolvedAnswer | null {
    const m = bestMatch(label, this.loadBank().filter((e) => !!e.answer).map((e) => ({ question: e.question, value: e })), 0.7);
    if (!m) return null;
    // If the stored answer was for a select with different options, still try to map it.
    if (options.length && !pickOption(options, m.value.answer)) return null;
    return { answer: m.value.answer, source: 'answer-bank', confidence: Math.min(0.95, 0.6 + m.score * 0.35) };
  }

  // -------------------------------------------------------------------
  // Profile heuristics
  // -------------------------------------------------------------------

  /**
   * Employment facts straight from the master resume: LinkedIn's "Work experience" step (Title,
   * Company, From/To month and year, "I currently work here", Description) and questions such as
   * "How long did you work at X?". The field's context says which employer card it belongs to.
   */
  private fromWorkHistory(field: FieldSpec, options: string[]): ResolvedAnswer | null {
    const entries: WorkEntry[] = loadWorkHistory(this.settingsService.getRaw().assessment.masterResumePath);
    if (!entries.length) return null;
    const label = (field.label || '').trim();
    const l = label.toLowerCase();
    // 2026-12-31 JDE Peet's: "notice period at your current employer" got "9 months (Apr 2026 - Present)" from the
    // work history. Notice / start-date questions are answered by the profile, never by a job's dates.
    if (isNoticeQuestion(label)) return null;
    const context = (field.context || '').toLowerCase();
    const all = `${context} ${l}`;
    const ok = (answer: string, confidence = 0.95): ResolvedAnswer => ({ answer, source: 'profile', confidence, note: 'From the master resume work history' });

    // Tenure questions: "How long did you work at ASVINFOMEDIA?", "Years at Brainerhub"
    if (/how long|duration|tenure|period|years? (at|with|in)\b|months? (at|with|in)\b/.test(l)) {
      const e = matchEntry(entries, label);
      if (e) {
        const t = tenure(e);
        if (AnswerService.expectsNumber(field) || field.type === 'number') return ok(String(Math.max(1, Math.round(t.years))));
        return ok(`${t.text} (${e.start} – ${e.end})`);
      }
    }

    // Work-experience card fields need the card context (which employer).
    const inExperience = /work experience|employment|experience|job history|position/.test(context) || /\b(from|to|start|end)\b.*\b(month|year)\b|\b(month|year)\b/.test(l) || /^(title|company|company name|employer|description|job title)$/.test(l);
    if (!inExperience) return null;
    const e = matchEntry(entries, `${context} ${label}`) || (/current|most recent/.test(all) ? entries[0] : null);
    if (!e) return null;

    const isStart = /\b(from|start|started|since|begin)\b/.test(all) && !/\b(to|end|until|ended)\b/.test(l);
    const isEnd = /\b(to|end|until|ended|till)\b/.test(all) && !isStart;
    if (/\bmonth\b/.test(l) && !/\byear\b/.test(l)) {
      if (isStart) return ok(monthName(e.startMonth));
      if (isEnd) return e.current ? ok(monthName(new Date().getMonth() + 1), 0.7) : ok(monthName(e.endMonth!));
      return null;
    }
    if (/\byear\b/.test(l) && !/\bmonth\b/.test(l) && !/experience|how many/.test(l)) {
      if (isStart) return ok(String(e.startYear));
      if (isEnd) return e.current ? ok(String(new Date().getFullYear()), 0.7) : ok(String(e.endYear));
      return null;
    }
    if (/currently work here|current(ly)? (employed|working)|present/.test(l) && (field.type === 'checkbox' || options.some((o) => /^(yes|no)\b/i.test(o)))) {
      return ok(e.current ? 'Yes' : 'No');
    }
    if (/^(job )?title$/.test(l) || /\btitle\b/.test(l)) return ok(e.title);
    if (/^company( name)?$/.test(l) || /\b(company|employer|organi[sz]ation)\b/.test(l)) return ok(e.company);
    if (/^(city|location)$/.test(l) || /\blocation\b/.test(l)) return ok(e.location);
    if (/employment type|job type|type of employment/.test(l)) {
      const pick = options.find((o) => new RegExp(e.employmentType, 'i').test(o));
      return ok(pick || e.employmentType);
    }
    if (/description|responsibilit|summary|role details|what did you do/.test(l)) {
      const limit = field.maxLength && field.maxLength > 40 ? field.maxLength : 1000;
      let text = e.bullets.join(' ');
      if (text.length > limit) text = text.slice(0, limit - 1).replace(/\s+\S*$/, '').trim();
      return ok(text || `${e.title} at ${e.company}`);
    }
    return null;
  }

  private fromProfile(field: FieldSpec, options: string[], loc?: JobLocation): ResolvedAnswer | null {
    const base = this.settingsService.getProfile();
    const p = loc ? { ...base, city: loc.city, state: loc.state, cannedAnswers: { ...base.cannedAnswers, preferred_location: loc.preferred } } : base;
    const l = (field.label || '').toLowerCase();
    const numeric = AnswerService.expectsNumber(field);
    const ok = (answer: string | number, confidence = 0.9): ResolvedAnswer => ({ answer: String(answer), source: 'profile', confidence });
    const yesNo = (v: boolean) => ok(v ? 'Yes' : 'No');

    // Identity
    if (/country code|phone country|dial code/.test(l)) {
      const code = p.phoneCountryCode.replace(/\s/g, '');
      const match = options.find((o) => o.replace(/\s/g, '').includes(code) || /india/i.test(o));
      return ok(match || code);
    }
    if (/\b(mobile|phone|contact number|whatsapp)\b/.test(l)) return ok(p.phone);
    if (/\be-?mail\b/.test(l)) return ok(p.email);
    if (/first name|given name/.test(l)) return ok(p.fullName.split(' ')[0]);
    if (/last name|family name|surname/.test(l)) return ok(p.fullName.split(' ').slice(1).join(' ') || p.fullName);
    if (/full name|your name|^name$/.test(l)) return ok(p.fullName);
    const asksForLink = field.type !== 'textarea' && l.length < 90 && /\b(url|link|profile|handle|username)\b/.test(l);
    if (/linkedin/.test(l) && asksForLink) return ok(p.linkedinUrl);
    if (/github/.test(l) && asksForLink) return ok(p.githubUrl);
    if (/portfolio|personal website|website|url/.test(l) && asksForLink) return ok(p.portfolioUrl);

    // Location
    if (/\b(city|location|where (are you|do you) (based|live|located|reside)|current location|residence)\b/.test(l)) {
      if (field.type === 'typeahead') return ok(`${p.city}, ${p.state}, ${p.country}`);
      if (field.type === 'text') return ok(loc?.zone === 'other' ? `${p.city}, ${p.state}, ${p.country} (ready to relocate)` : `${p.city}, ${p.state}, ${p.country}`);
      const match = options.find((o) => new RegExp(p.city, 'i').test(o)) || options.find((o) => /india/i.test(o));
      return match ? ok(match) : ok(p.city);
    }
    if (/\bcountry\b/.test(l) && !/code/.test(l)) return ok(p.country);
    if (/\b(state|province)\b/.test(l)) return ok(p.state);
    if (/pin ?code|zip|postal/.test(l)) return ok('380001', 0.6);

    // Threshold questions ("Do you have 5+ years of ...", "at least 3 years", "minimum of 2 years"): compare
    // against the profile (per-skill years when a skill is named, else total) and answer honestly.
    const thr = l.match(/(\d+(?:\.\d+)?)\s*\+\s*(?:years?|yrs)|(?:at least|minimum(?: of)?|more than|over|above)\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs)|(\d+(?:\.\d+)?)\s*(?:or more|\+)\s*(?:years?|yrs)/);
    if (thr && /experience|years|yrs/.test(l) && (field.type === 'radio' || field.type === 'select' || field.type === 'checkbox' || options.some((o) => /^(yes|no)\b/i.test(o)))) {
      const need = parseFloat(thr[1] || thr[2] || thr[3]);
      const skill = extractSkillFromLabel(field.label);
      const have = (skill ? this.yearsForSkill(skill, p) : null) ?? p.totalExperienceYears;
      return yesNo(have >= need);
    }

    // Tenure in the current company (2026-11-23: "How many years have you been in your current company?" got the
    // total experience, "3+ years"; the current role, Veltora Tech, started Apr 2026).
    if (AnswerService.isTenureQuestion(l)) {
      const months = this.currentRoleMonths();
      if (months !== null) {
        const years = Math.round((months / 12) * 10) / 10;
        if (options.length) {
          const lessThanOne = options.find((o) => /less than 1|< ?1|under 1|0\s*[-–]\s*1\b|0-12 months/i.test(o));
          if (months < 12 && lessThanOne) return ok(lessThanOne, 0.9);
          return ok(String(years), 0.85);
        }
        // A real number box gets whole years (7 months -> 1); a text box gets the plain fact.
        if (field.type === 'number') return ok(Math.max(0, Math.round(months / 12)), 0.85);
        return ok(months < 12 ? `${months} months` : `${years} years`, 0.85);
      }
    }

    // Experience (numbers only for "how many years"-style questions, never for "describe your experience..." prose)
    const descriptive =
      field.type === 'textarea' ||
      /\b(describe|tell us|explain|elaborate|share|walk (us|me) through|in detail)\b/.test(l) ||
      (/\bwhat (is|was|are|were)\b/.test(l) && !/\bhow many\b|\byears?\b/.test(l));
    if (/experience|years|yrs/.test(l) && !/salary|ctc|compensation/.test(l) && !descriptive) {
      const skill = extractSkillFromLabel(field.label);
      if (skill) {
        const years = this.yearsForSkill(skill, p);
        if (years !== null) return ok(numeric ? Math.round(years) : years, 0.85);
        return ok(numeric ? Math.max(0, p.totalExperienceYears - 1) : Math.max(0, p.totalExperienceYears - 1), 0.5);
      }
      if (/total|overall|professional|work|software|relevant|industry|it experience|development experience/.test(l) || numeric) {
        return ok(p.totalExperienceYears, 0.85);
      }
    }

    // Compensation
    if (/\b(ctc|salary|compensation|pay|package|remuneration|gross fixed|expected gross)\b/.test(l)) {
      // US dollars: the owner's remote-role figure (same as the employer-site forms, $36,000 a year); the local model
      // once typed the LPA number as dollars ("12", Awesome Motive 2026-11-10). Other currencies: the owner answers.
      if (/\b(usd|dollars?)\b|\$/.test(l)) {
        const year = (p as any).expectedSalaryUsdYear || 36000;
        const monthlyUsd = /\b(monthly|per month|a month|each month|p\.?m\.?)\b/.test(l);
        const n = monthlyUsd ? Math.round(year / 12) : year;
        return ok(numeric || /\(in usd\)|in usd/.test(l) ? n : `${n.toLocaleString('en-US')} USD ${monthlyUsd ? 'per month' : 'per year'}`, 0.85);
      }
      if (/\b(eur|euros?|gbp|pounds?|aed|sgd|cad|aud)\b|[\u20ac\u00a3]/.test(l)) return null;
      const current = /current|present|existing|drawing/.test(l) || /^\s*ctc\s*[?:.]?\s*$/.test(l);
      const lpa = current ? p.currentCtcLpa : p.expectedCtcSingleLpa;
      const monthly = /\b(monthly|per month|a month|each month|p\.?m\.?)\b/.test(l);
      if (monthly) {
        const perMonth = Math.round((lpa * 100000) / 12);
        return ok(numeric ? perMonth : `${perMonth.toLocaleString('en-IN')} INR per month`, 0.8);
      }
      if (/\b(inr|rupees?|rs\.?|per annum|annual|lakhs?|lacs?|lpa)\b|\u20b9/.test(l) || numeric) {
        // Numeric field: give an absolute INR figure when the label implies rupees, else LPA.
        // No unit in the label + numeric box: recruiters in India read a bare number as INR per year.
        const absolute = (/\b(inr|rupees?|rs\.?|annual|per annum)\b|\u20b9/.test(l) || (numeric && !/\b(lpa|lakhs?|lacs?|lakh)\b/.test(l))) && !/\b(lpa|lakhs?|lacs?|lakh)\b/.test(l);
        return ok(absolute ? lpa * 100000 : lpa, 0.75);
      }
      return ok(current ? `${lpa} LPA` : `${p.expectedCtcLpaMin}-${p.expectedCtcLpaMax} LPA`, 0.8);
    }

    // Notice / availability
    if (/notice period|notice/.test(l)) {
      if (numeric || /days/.test(l)) return ok(p.noticePeriodDays, 0.9);
      return ok(p.noticePeriod);
    }
    if (/when can you (start|join)|how soon\b.*\b(join|start)|start date|joining date|available to (start|join)|availability|earliest/.test(l)) {
      if (field.type === 'date') return ok(this.formatDate(new Date(Date.now() + p.noticePeriodDays * 86400000)));
      if (numeric) return ok(p.noticePeriodDays);
      return ok(p.noticePeriodDays === 0 ? 'Immediately' : `Within ${p.noticePeriodDays} days`);
    }

    // LinkedIn extras we never opt into unattended.
    if (/top choice|follow .* company|follow .* to stay up to date|share my profile|sign me up|newsletter|promotional/.test(l) && (field.type === 'checkbox' || field.type === 'radio')) {
      return yesNo(false);
    }

    // Yes/No policy questions
    if (/sponsorship|sponsor|work visa|visa/.test(l)) {
      // "Will you require sponsorship?" -> No. "Can you work without sponsorship?" -> Yes.
      const positive = /without|not require|don't require|no sponsorship/.test(l);
      return yesNo(positive ? !p.requiresVisaSponsorship : p.requiresVisaSponsorship);
    }
    if (/legally authori[sz]ed|authori[sz]ed to work|eligible to work|right to work|work permit|work authori[sz]ation/.test(l)) {
      return yesNo(p.legallyAuthorized);
    }
    // Location: open to relocation never means "I live there". With options like "Yes, I'm in Hyderabad" /
    // "I can relocate to Hyderabad", take the relocation one (CAW got "Yes, I'm in Hyderabad", 9 Nov 2026).
    const isLocationQ = /relocat|commut|on-?site|in-?office|hybrid|work from (the |our )?office|located in|based in|reside|residing|living in|live in|staying in/.test(l);
    // The question names the area the owner gives for this job (Gurugram for NCR jobs, Ahmedabad for Gujarat jobs).
    const ownCity = (!!p.city && l.includes(p.city.toLowerCase())) || (!!loc && loc.zone !== 'other' && zoneOf(l) === loc.zone);
    if (isLocationQ && options.length && !ownCity && p.openToRelocation) {
      const reloc = options.find((o) => /relocat|willing to (move|shift)|can (move|shift)|open to (move|shift)/i.test(o) && !/^no\b|not\b/i.test(o.trim()));
      if (reloc) return ok(reloc);
    }
    // "Are you currently living in Pune?" asks where you live, not whether you would move: answer truthfully.
    if (!ownCity && !/relocat|willing|open to|comfortable|able to|can you|will you|ready to/.test(l) && /\b(currently|presently)\b.*\b(living|residing|based|located|staying)\b|\bare you (living|residing|based|located|staying) in\b|\bdo you (live|reside|stay) in\b/.test(l)) {
      return yesNo(false);
    }
    if (/relocat/.test(l)) return yesNo(p.openToRelocation);
    if (/\bremote\b/.test(l) && /comfortable|willing|open|able|ok/.test(l)) return yesNo(p.openToRemote);
    if (/commut|on-?site|in-?office|hybrid|work from (the )?office|located in|based in|reside in/.test(l)) {
      return yesNo(p.openToRelocation);
    }
    if (/background check|drug test|reference check|verification/.test(l)) return yesNo(true);
    if (/18 years|legal age|at least 18/.test(l)) return yesNo(true);
    if (/bachelor|degree|graduat|education|qualification/.test(l)) {
      if (options.length) {
        const m = options.find((o) => /bachelor/i.test(o)) || null;
        if (m) return ok(m);
      }
      return /do you|have you|hold/.test(l) ? yesNo(true) : ok(p.highestEducation);
    }
    if (/english|language|proficien|fluent/.test(l)) {
      if (options.length) {
        const m = options.find((o) => /professional|fluent|native|bilingual|advanced|c1|c2/i.test(o));
        if (m) return ok(m);
      }
      return field.type === 'radio' || field.type === 'select' ? yesNo(true) : ok('Professional working proficiency');
    }
    if (/gender/.test(l) && options.length) {
      const m = pickOption(options, p.gender);
      if (m) return ok(m);
    }
    // 2026-12-31: questions about the hiring company are answered above (No); this stays for the generic status question.
    // if (/currently employed|are you (currently )?working|employment status/.test(l)) return yesNo(true);
    if (/currently employed|are you (currently )?working|employment status/.test(l) && !isHiringCompanyEmploymentQuestion(field.label || "")) return yesNo(true);
    if (/previously (worked|applied|employed)|ever (worked|been employed)|former employee|worked (for|at|with) us/.test(l)) return yesNo(false);
    if (/referred|referral|how did you hear/.test(l)) {
      if (options.length) {
        const m = options.find((o) => /linkedin/i.test(o));
        if (m) return ok(m);
      }
      return ok('LinkedIn', 0.8);
    }
    if (/agree|consent|acknowledge|certify|confirm|privacy|terms|accurate|true and complete/.test(l) && (field.type === 'checkbox' || field.type === 'radio')) {
      return yesNo(true);
    }

    // Canned prose
    if (/why (do you want|are you interested|should we|this role|this company)|interest in/.test(l) && p.cannedAnswers.why_interested) {
      return ok(p.cannedAnswers.why_interested, 0.6);
    }
    if (/saas/.test(l) && p.cannedAnswers.saas_experience) return ok(p.cannedAnswers.saas_experience, 0.7);
    if (/\b(ai|llm|genai|machine learning)\b/.test(l) && /product|built|experience/.test(l) && p.cannedAnswers.ai_products) {
      return ok(p.cannedAnswers.ai_products, 0.7);
    }
    if (/preferred location|work location preference/.test(l) && p.cannedAnswers.preferred_location) {
      return ok(p.cannedAnswers.preferred_location, 0.8);
    }
    return null;
  }

  private yearsForSkill(skill: string, p: ProfileSettings): number | null {
    const s = skill.toLowerCase().replace(/\s+/g, ' ').trim();
    const map = p.experienceYears || {};
    if (map[s] !== undefined) return map[s];
    const keys = Object.keys(map).sort((a, b) => b.length - a.length);
    for (const k of keys) {
      if (s.includes(k) || k.includes(s)) return map[k];
    }
    // Compound labels like "React / Node.js": take the max of any component.
    const parts = s.split(/[\/,&]| and | or /).map((x) => x.trim()).filter(Boolean);
    const found = parts.map((part) => keys.find((k) => part.includes(k) || k.includes(part))).filter(Boolean) as string[];
    if (found.length) return Math.max(...found.map((k) => map[k]));
    return null;
  }

  private formatDate(d: Date): string {
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}/${dd}/${d.getFullYear()}`;
  }

  // -------------------------------------------------------------------
  // Claude fallback with full context
  // -------------------------------------------------------------------

  private async fromClaude(field: FieldSpec, options: string[], ctx: { job: Job; application: Application }): Promise<ResolvedAnswer | null> {
    const p = this.settingsService.getProfile();
    const resume = ctx.application.resumeJson
      ? JSON.stringify(ctx.application.resumeJson).slice(0, 6000)
      : '(no tailored resume; use the profile)';
    const known = (ctx.application.screeningQA || []).map((q) => `- ${q.question}: ${q.answer}`).join('\n');
    const constraints: string[] = [];
    if (field.type === 'number') constraints.push('The field accepts a NUMBER only. Return an integer (no units, no decimals unless required).');
    if (options.length) constraints.push(`The answer MUST be exactly one of these options:\n${options.map((o) => `  * ${o}`).join('\n')}`);
    if (field.type === 'checkbox') constraints.push('Answer "Yes" to tick the box or "No" to leave it unticked.');
    if (field.type === 'date') constraints.push('Return a date as MM/DD/YYYY.');
    if (field.type === 'textarea') constraints.push('Keep it under 120 words, first person, specific, no fluff.');
    if (field.type === 'text') constraints.push('Keep it short (a number, a phrase or one sentence).');
    if (field.errorHint) constraints.push(`LinkedIn rejected the previous value "${field.previousValue ?? ''}" with this error: "${field.errorHint}". Fix it.`);

    const prompt = `You are filling a LinkedIn Easy Apply form on behalf of the candidate. Answer truthfully from the data below. Never invent experience. If a question is about demographics, prefer a decline/prefer-not-to-say option when offered.

<question type="${field.type}">${field.label}</question>
${field.placeholder ? `<placeholder>${field.placeholder}</placeholder>` : ''}

<constraints>
${constraints.join('\n') || 'None'}
</constraints>

<job title="${ctx.job.title}" company="${ctx.job.company}">
${(ctx.job.jdText || '').slice(0, 3500)}
</job>

<candidate_profile>
${JSON.stringify(p)}
</candidate_profile>

<tailored_resume>
${resume}
</tailored_resume>

<already_answered>
${known || '(none)'}
</already_answered>

Return JSON: {"answer": "<the exact value to enter>", "confidence": <0-1>, "reasoning": "<one line>"}`;

    const out = await this.aiService.completeJson<{ answer: string | number; confidence?: number }>(prompt, {
      system: 'You fill job application forms accurately and concisely.',
      maxTokens: 500,
      temperature: 0.2,
    });
    if (out?.answer === undefined || out.answer === null) return null;
    const conf = typeof out.confidence === 'number' ? out.confidence : 0.6;
    // A small local model over-rates itself: cap its confidence so a shaky answer still counts as low confidence.
    if (this.aiService.isLocal()) return { answer: String(out.answer).trim(), source: 'local-model', confidence: Math.min(conf, 0.8), note: `Local model ${this.aiService.localModel}` };
    return { answer: String(out.answer).trim(), source: 'claude', confidence: conf };
  }

  // -------------------------------------------------------------------
  // Constraints and defaults
  // -------------------------------------------------------------------

  /** "How many years of experience with X?" style questions; not "which year did you graduate", CTC, age. */
  /** "How long / how many years have you been in your current company / role / organisation?" */
  static isTenureQuestion(label: string): boolean {
    const l = (label || '').toLowerCase();
    return /\b(current|present|existing|latest)\s+(company|organi[sz]ation|employer|firm|role|job|position)\b|\bwith (your )?current (company|employer|organi[sz]ation)\b/.test(l) && /\b(years?|yrs|months?|how long|tenure|since when)\b/.test(l);
  }

  /** Months since the current role started (the master's first experience entry, e.g. Veltora Tech, Apr 2026). */
  private currentRoleMonths(now = new Date()): number | null {
    const cur = loadWorkHistory(this.settingsService.getRaw().assessment.masterResumePath)[0];
    if (!cur?.startYear || !cur?.startMonth) return null;
    const m = (now.getFullYear() - cur.startYear) * 12 + (now.getMonth() + 1 - cur.startMonth);
    return m < 0 ? null : m;
  }

  static isYearsQuestion(label: string): boolean {
    const l = (label || '').toLowerCase();
    if (/\b(ctc|salary|lpa|inr|package|compensation|age|born|birth|graduat\w*|passing|passed|completion|which year|what year|year of|start year|end year|from year|to year)\b/.test(l)) return false;
    if (/^\s*year\s*$/.test(l)) return false;
    return /\b(how many|number of|total)\b[^?]*\b(years?|yrs)\b|\b(years?|yrs)\b[^?]*\b(experience|hands-on|worked|working|spent|developing|development|professional|using|with|in)\b|\bexperience\b[^?]*\b(years?|yrs)\b/.test(l);
  }

  /**
   * Years as a count from free text: "3 years (2023-2026)" -> 3, "2-3 years" -> 3, "18 months" -> 1.5,
   * "since 2024" -> 2, "2023-2026" -> 3. A bare calendar year ("2024") is NOT a count: null, so the
   * caller falls through to the next source instead of typing a year into a years box.
   */
  static yearsFromText(answer: string): number | null {
    const now = new Date().getFullYear();
    const text = (answer || '').replace(/,/g, '');
    const calendar = (text.match(/\b(19|20)\d{2}\b/g) || []).map(Number).filter((y) => y >= 1990 && y <= now + 1);
    const counts = (text.match(/\d+(\.\d+)?/g) || []).map(Number).filter((n) => !calendar.includes(n) && n >= 0 && n <= 40);
    const months = text.match(/(\d+)\s*months?\b/i);
    if (months && counts.length === 1 && counts[0] === parseInt(months[1], 10)) return Math.round((counts[0] / 12) * 2) / 2;
    if (counts.length) return Math.max(...counts);
    if (/\bsince\b/i.test(text) && calendar.length === 1) return Math.max(0, now - calendar[0]);
    if (calendar.length >= 2) return Math.max(0, Math.max(...calendar) - Math.min(...calendar));
    return null;
  }

  /** Labels like "notice period in days" or "current CTC in INR" want a bare number even in a text box. */
  static expectsNumber(field: FieldSpec): boolean {
    if (field.type === 'number') return true;
    // LinkedIn rejected a non-numeric value: the box only takes digits.
    if (field.errorHint && /invalid|number|numeric|digit/i.test(field.errorHint) && field.previousValue && /[^\d.,\s]/.test(field.previousValue)) return true;
    const l = `${field.label} ${field.placeholder || ''}`.toLowerCase();
    return /\b(in days|number of days|in inr|in rupees|in lakhs?|in lpa|\(days\)|\(years\)|\(inr\)|\(lpa\)|number of years|how many)\b/.test(l) || /example:\s*\d+\s*$/.test(l);
  }

  private constrain(field: FieldSpec, options: string[], r: ResolvedAnswer): ResolvedAnswer | null {
    let answer = r.answer;
    if (options.length) {
      const picked = pickOption(options, answer);
      if (!picked) return null;
      answer = picked;
    } else if (AnswerService.isYearsQuestion(field.label)) {
      // "3 years (2023-2026)" -> 3, "since 2024" -> 2; a bare "2024" is rejected so the next source answers.
      const y = AnswerService.yearsFromText(answer);
      if (y === null || y > 40) return null;
      if (AnswerService.expectsNumber(field) || field.type === 'number') answer = String(Number.isInteger(y) ? y : Math.round(y));
      else if (!/[a-z]/i.test(answer)) answer = String(y);
    } else if (AnswerService.expectsNumber(field)) {
      // "15-30 days" -> 30, "9-12 LPA" -> 12, "8 LPA" -> 8 (or 800000 when INR is asked).
      const nums = (answer.replace(/,/g, '').match(/\d+(\.\d+)?/g) || []).map(Number);
      if (!nums.length) return null;
      let n = Math.max(...nums);
      const l = field.label.toLowerCase();
      const wantsInr = /\b(inr|rupees?|rs\.?)\b|\u20b9/.test(l) || (/\b(ctc|salary|compensation|pay|package)\b/.test(l) && !/\b(lpa|lakhs?|lacs?|lakh)\b/.test(l));
      if (wantsInr && n < 1000) n = n * 100000; // LPA figure typed into an INR box
      // Annual -> monthly only for figures that cannot be monthly pay (2026-11-13: the profile's 1,00,000 a month was
      // divided again to 8,333).
      if (/\b(monthly|per month|a month|each month)\b/.test(l) && n >= 600000) n = Math.round(n / 12);
      if (/lpa|lakh/.test(l) && n >= 100000) n = Math.round(n / 100000);
      answer = String(Number.isInteger(n) ? n : Math.round(n));
    } else if (field.type === 'number') {
      const m = answer.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
      if (!m) return null;
      // LinkedIn numeric fields usually reject decimals: round years.
      const n = parseFloat(m[0]);
      answer = Number.isInteger(n) ? String(n) : String(Math.round(n));
    } else if (field.type === 'checkbox') {
      answer = /^(yes|true|y)\b/i.test(answer) ? 'Yes' : 'No';
    }
    return { ...r, answer };
  }

  /** Re-word a known fact so it fits the field (local model, then a fixed wording); checked for grounding and guardrails. */
  private async reshape(field: FieldSpec, options: string[], fact: ResolvedAnswer): Promise<ResolvedAnswer | null> {
    const label = field.label || '';
    const ok = (text: string | null | undefined, how: string): ResolvedAnswer | null => {
      const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, field.maxLength && field.maxLength > 20 ? field.maxLength : 600);
      if (!t || !rewriteIsGrounded(fact.answer, t)) return null;
      if (rejectAnswer({ label, type: field.type, options }, t, fact.source)) return null;
      this.logger.log(`Reshaped ${fact.source} answer for "${label.slice(0, 70)}" (${how}): "${t.slice(0, 80)}"`);
      return { answer: t, source: fact.source, confidence: Math.min(fact.confidence, 0.9), note: `Re-worded from "${fact.answer.slice(0, 60)}" (${how})` };
    };
    if (this.aiService.isLocal() || (AnswerService.USE_CLAUDE_API_FOR_ANSWERS && this.aiService.isConfigured())) {
      try {
        const r = await Promise.race([
          this.aiService.completeJson<{ answer?: string }>(reshapePrompt(label, field.type, field.maxLength, fact.answer), { maxTokens: 200, temperature: 0.1 }),
          new Promise<null>((res) => setTimeout(() => res(null), 45000)),
        ]);
        const got = ok(r?.answer, 'local model');
        if (got) return got;
      } catch (err: any) {
        this.logger.warn(`Reshape by the model failed for "${label.slice(0, 70)}": ${err.message}`);
      }
    }
    return ok(templateReshape(label, fact.answer), 'fixed wording');
  }

  private defaultAnswer(field: FieldSpec, options: string[]): ResolvedAnswer {
    const p = this.settingsService.getProfile();
    const l = (field.label || '').toLowerCase();
    if (options.length) {
      const yes = options.find((o) => /^yes\b/i.test(o));
      const decline = declineOption(options);
      const pick = DEMOGRAPHIC.test(l) && decline ? decline : yes || options[0];
      return { answer: pick, source: 'default', confidence: 0.2, note: 'No confident answer; picked a default option' };
    }
    if (field.type === 'number') {
      return { answer: String(/experience|years/.test(l) ? p.totalExperienceYears : 0), source: 'default', confidence: 0.2, note: 'Numeric default' };
    }
    // Unknown optional boxes stay unticked; required consent boxes are ticked.
    if (field.type === 'checkbox') return { answer: field.required ? 'Yes' : 'No', source: 'default', confidence: 0.3 };
    return { answer: '', source: 'default', confidence: 0, note: 'Left blank: no answer available' };
  }
}

/**
 * Owner rule 2026-12-28: an on-site / hybrid job abroad whose posting sponsors the visa. The owner is an Indian citizen,
 * so for that country he needs sponsorship and is not yet authorised to work there. Truthful answers only.
 */
export function visaAnswerForSponsoredJob(label: string, field: { type?: string; maxLength?: number }, options: string[]): ResolvedAnswer | null {
  const l = label.toLowerCase();
  const pick = (want: 'Yes' | 'No') => (options.length ? options.find((o) => (want === 'Yes' ? /^\s*yes\b/i : /^\s*no\b/i).test(o)) || null : null);
  const short = (field.maxLength ?? 999) < 40 || field.type === 'checkbox';
  let yes: boolean;
  if (/without (any )?(visa )?sponsorship|no sponsorship (needed|required)/.test(l)) yes = false; // "can you work without sponsorship?"
  else if (/(require|need|requir)\w*[^?]{0,40}(sponsor|visa|permit)|sponsorship[^?]{0,20}(required|needed)/.test(l)) yes = true;
  else if (/authori[sz]ed|eligible|legally|right to work|have (a )?(valid )?(work )?(visa|permit)|hold (a )?(valid )?(work )?(visa|permit)/.test(l)) yes = false;
  else if (/sponsor/.test(l)) yes = true;
  else return null;
  const text = yes
    ? 'Yes. I am an Indian citizen and will need visa sponsorship for this role, which the posting says is offered.'
    : 'No. I am an Indian citizen and would need the visa sponsorship this role offers to work there.';
  const answer = options.length ? pick(yes ? 'Yes' : 'No') : short ? (yes ? 'Yes' : 'No') : text;
  return answer ? { answer, source: 'profile', confidence: 0.95 } : null;
}
