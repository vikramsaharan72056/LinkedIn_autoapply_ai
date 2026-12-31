import { Injectable } from '@nestjs/common';
import { AlertService } from '../alerts/alert.service';
import { EasyApplyService } from '../easy-apply/easy-apply.service';
import { AiService } from '../ai/ai.service';

export interface RelayItem {
  /** Stable per question / alert, so the phone notifies each one once. */
  id: string;
  kind: 'question' | 'alert' | 'agent';
  title: string;
  text: string;
  since: string;
  /** Owner request 2026-12-29: what the phone reads aloud (short, no "open AutoApply" wording). */
  speech?: string;
  /** The answer choices of a form question, read aloud and matched against the spoken answer. */
  options?: string[];
  /** true when POST /phone/answer can settle it from the phone (questions and alerts; Claude Code cannot). */
  answerable?: boolean;
}

/** Alerts that only inform (nothing to answer); they are not relayed to the phone (owner 2026-12-29). */
const INFO_ONLY_ALERTS = new Set(['session_start', 'session_end', 'test']);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const ORDINALS: Record<string, number> = { first: 1, one: 1, '1': 1, second: 2, two: 2, '2': 2, third: 3, three: 3, '3': 3, fourth: 4, four: 4, '4': 4, fifth: 5, five: 5, '5': 5 };

/**
 * Match a spoken answer to one of the question's options: the exact option, an option the speech contains (longest
 * wins), an option that contains the whole speech, or "option 2" / "the second one". Null when nothing fits.
 */
const NUMBER_WORDS: Record<string, number> = { zero: 0, none: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 };

/** Questions that want a number (the form rejects words: the 2026-12-29 RockstarDevelopers "Invalid input"). */
export function wantsNumber(question: string, type?: string): boolean {
  return type === 'number' || /^(how many|how much|number of|wie viele|in wie vielen|wie viel)\b|\byears? of\b|\bjahre\b/i.test(question.trim());
}

/** The number in a spoken answer ("five", "about 5 projects", "4.5"); null when there is none. */
export function spokenNumber(spoken: string): string | null {
  const s = norm(spoken);
  const d = spoken.match(/\d+(?:[.,]\d+)?/);
  if (d) return d[0].replace(',', '.');
  for (const w of s.split(' ')) if (w in NUMBER_WORDS) return String(NUMBER_WORDS[w]);
  return null;
}

/** "Come again", "repeat", "what was the question": read the question again instead of taking it as the answer. */
export const REPEAT_RE = /^(come again|repeat( that| it| the question)?|say (it |that )?again|again|pardon|sorry|what|what was (that|the question)|read (it )?again|i did ?n.?t (get|hear) (it|that))[.?! ]*$/i;
const YES_RE = /^(yes|yeah|yep|yup|correct|right|confirm|confirmed|send( it)?|ok(ay)?|haan|ha|sure)[.!]*$/i;
// const NO_RE = /^(no|nope|wrong|cancel|change( it)?|not (that|correct)|nahi)[.!]*$/i;
const NO_RE = /^(no|nope|wrong|cancel|change( it)?|not (that|correct)|nahi|(no,? )?(don'?t|do not) send( it)?)[.!]*$/i;

/**
 * 2026-12-30 phone test bug: the microphone also hears the phone's own read-back, so "I understood your answer as 5 ...
 * it's 4, not 5" reached the PC and 5 was proposed again and again. Remove the phone's own sentences before judging.
 */
const PHONE_PHRASES = [
  /i understood your answer as:?\s*[\w.]+/gi,
  /say yes to send( it)?/gi,
  /or tell me the right answer/gi,
  /or say the answer again/gi,
  /this is a practice question/gi,
  /you can talk it through with me/gi,
  /nothing is sent anywhere/gi,
  /okay,? not sent/gi,
  /how many years of experience do you have as a software developer\??/gi,
];
export function stripPhoneEcho(heard: string, phoneSaid?: string): string {
  let t = ` ${heard} `;
  for (const re of PHONE_PHRASES) t = t.replace(re, ' ');
  // Whole sentences the phone just spoke (question text included), matched loosely.
  for (const sentence of (phoneSaid || '').split(/[.?!]+/).map((x) => norm(x)).filter((x) => x.split(' ').length >= 4)) {
    const words = sentence.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    t = t.replace(new RegExp(words.join('[^a-z0-9]+'), 'gi'), ' ');
  }
  return t.replace(/\s+/g, ' ').trim();
}

/**
 * Owner rule 2026-12-30: "whenever I give you an instruction, it will always be in English; treat everything else as
 * background noise (music, a cricket match, the news, a Hindi course video)". Mostly non-Latin script = not for us.
 */
export function isBackgroundSpeech(heard: string): boolean {
  const letters = heard.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters) return false;
  const latin = (letters.match(/[a-z]/gi) || []).length;
  return latin / letters.length < 0.7;
}

/** The number the owner means, ignoring the ones he rejects: "it's 4, not 5" -> 4, "not 5, four" -> 4, "no 5" alone -> null. */
export function correctedNumber(spoken: string): string | null {
  const words = spoken.toLowerCase().replace(/[^a-z0-9.' ]+/g, ' ').split(/\s+/).filter(Boolean);
  let last: string | null = null;
  words.forEach((w, i) => {
    const n = /^\d+(\.\d+)?$/.test(w) ? w : w in NUMBER_WORDS ? String(NUMBER_WORDS[w]) : null;
    if (n === null) return;
    // const before = words.slice(Math.max(0, i - 2), i).join(' ');
    // Only the words since the previous number count: in "not 5, four" the "not" belongs to 5.
    let from = Math.max(0, i - 2);
    for (let k = i - 1; k >= from; k--) if (/^\d/.test(words[k]) || words[k] in NUMBER_WORDS) from = k + 1;
    const before = words.slice(from, i).join(' ');
    if (/\b(not|isn'?t|no|never|instead of)\b/.test(before)) return;
    last = n;
  });
  return last;
}

export function matchSpokenOption(spoken: string, options: string[]): string | null {
  const s = norm(spoken);
  if (!s || !options.length) return null;
  const opts = options.map((o) => ({ o, n: norm(o) })).filter((x) => x.n);
  const exact = opts.find((x) => x.n === s);
  if (exact) return exact.o;
  const inSpeech = opts.filter((x) => new RegExp(`(^| )${x.n.replace(/[+]/g, '\\+')}( |$)`).test(s)).sort((a, b) => b.n.length - a.n.length);
  if (inSpeech.length) return inSpeech[0].o;
  const containing = opts.filter((x) => x.n.includes(s));
  if (containing.length === 1) return containing[0].o;
  const m = s.match(/(?:option|number|the)?\s*(first|second|third|fourth|fifth|one|two|three|four|five|[1-5])(?: one| option)?$/);
  if (m && /option|number|one$|first|second|third|fourth|fifth/.test(s)) {
    const i = ORDINALS[m[1]];
    if (i && i <= options.length) return options[i - 1];
  }
  return null;
}

/**
 * Owner request 2026-12-28: anything waiting for the owner on the PC that he has not answered for a while goes to
 * the phone. The phone app's always-on service asks GET /phone/pending every minute and turns each new item into a
 * notification (no Firebase needed). Three sources:
 *  - a LinkedIn form question the engine could not answer (it times out after a few minutes, so it is relayed sooner);
 *  - owner alerts still active (not acknowledged with "I'm here");
 *  - Claude Code on the PC waiting for his answer (reported by Claude Code hooks via POST /phone/agent).
 */
@Injectable()
export class PhoneRelayService {
  private agent: { since: string; message: string } | null = null;
  /** Owner 2026-12-29: a spoken answer is read back and sent only after "yes" (talk near the phone went into a form). */
  private toConfirm: { id: string; answer: string | null } | null = null;
  /** Owner 2026-12-29: "a proper session, back and forth": everything said about one question, for the local model. */
  private talk: { id: string; turns: { who: 'owner' | 'phone'; text: string }[] } | null = null;

  constructor(
    private readonly alerts: AlertService,
    private readonly easyApply: EasyApplyService,
    private readonly ai: AiService,
  ) {}

  private remember(id: string, who: 'owner' | 'phone', text: string) {
    if (this.talk?.id !== id) this.talk = { id, turns: [] };
    this.talk.turns.push({ who, text: text.slice(0, 400) });
    if (this.talk.turns.length > 24) this.talk.turns.splice(0, this.talk.turns.length - 24);
  }

  /**
   * The local model (Ollama; never the Anthropic API) reads the whole conversation about one question and either
   * settles on the owner's final answer or replies (explains the question, asks what he means). Null when the local
   * model is off or fails; the caller then falls back to the plain rules.
   */
  private async converse(q: { question: string; options?: string[]; suggested?: string; company?: string; title?: string; type?: string }, id: string): Promise<{ action: 'propose' | 'reply'; answer?: string; say: string } | null> {
    if (!this.ai.isLocal() || !this.talk || this.talk.id !== id) return null;
    const numeric = wantsNumber(q.question, q.type);
    const transcript = this.talk.turns.map((t) => `${t.who === 'owner' ? 'OWNER' : 'PHONE'}: ${t.text}`).join('\n');
    const prompt = [
      `A job application form for ${q.company || 'a company'}${q.title ? ` (${q.title})` : ''} asks the owner this question:`,
      `QUESTION: ${q.question}`,
      q.options?.length ? `ALLOWED ANSWERS (the answer must be exactly one of these): ${q.options.join(' | ')}` : numeric ? 'The answer must be a plain number (digits only).' : 'The answer is free text, short.',
      q.suggested ? `The system's own suggestion: ${q.suggested}` : '',
      '',
      'Conversation so far, spoken on the phone (speech recognition, may have misheard words; the owner may also be talking to other people or another assistant nearby):',
      transcript,
      '',
      'Decide what to do next:',
      '- "propose": the owner has clearly given his final answer to THIS question (take the latest decision if he changed his mind; "use your suggestion" means the suggestion). Put it in "answer" in the allowed form, and in "say" read it back briefly.',
      '- "reply": he has not answered yet, asked something (what the question means, what to choose), is thinking aloud, or the words are not about this question. In "say" answer him in one or two short spoken sentences and ask for his answer. Never invent facts about him.',
      'Return JSON: {"action": "propose" | "reply", "answer": string (only for propose), "say": string}',
    ].filter((l) => l !== '').join('\n');
    try {
      const r = await this.ai.completeJson<{ action?: string; answer?: string; say?: string }>(prompt, { maxTokens: 300, temperature: 0.1 });
      const action = r?.action === 'propose' ? 'propose' : 'reply';
      const say = String(r?.say || '').slice(0, 400);
      if (action === 'reply') return { action, say: say || 'Sorry, what is your answer?' };
      let answer = String(r?.answer ?? '').trim();
      if (q.options?.length) answer = matchSpokenOption(answer, q.options) || '';
      else if (numeric) answer = spokenNumber(answer) || '';
      if (!answer) return { action: 'reply', say: say || 'Sorry, I did not get a valid answer. Please say it again.' };
      return { action: 'propose', answer, say };
    } catch {
      return null;
    }
  }

  setAgent(state: 'waiting' | 'active', message?: string) {
    if (state === 'waiting') {
      // Keep the first moment of waiting; a second notice (e.g. the idle reminder) only updates the text.
      this.agent = { since: this.agent?.since || new Date().toISOString(), message: String(message || 'Claude Code is waiting for your answer').slice(0, 600) };
    } else {
      this.agent = null;
    }
    return { ok: true, agent: this.agent };
  }

  pending(opts: { alertsAfterSec?: number; questionsAfterSec?: number; agentAfterSec?: number } = {}): { items: RelayItem[]; at: string } {
    const now = Date.now();
    const older = (iso: string, sec: number) => now - new Date(iso).getTime() >= sec * 1000;
    const items: RelayItem[] = [];
    const q = this.easyApply.getState().pendingQuestion;
    if (q && older(q.askedAt, opts.questionsAfterSec ?? 120)) {
      items.push({
        id: `q-${q.id}`,
        kind: 'question',
        title: `Answer needed: ${q.company || 'a job'}`,
        text: `${q.question}${q.suggested ? ` (suggested: ${q.suggested})` : ''}. Open AutoApply to answer before it times out.`,
        since: q.askedAt,
        speech: `AutoApply question for ${q.company || 'a job'}${q.title ? `, ${q.title}` : ''}. ${q.question.replace(/[*]+$/, '')}.${q.options?.length ? ` The choices are: ${q.options.slice(0, 6).join('; ')}.` : ''}${q.suggested ? ` My suggestion is ${q.suggested}.` : ''}`,
        options: q.options,
        answerable: true,
      });
    }
    for (const a of this.alerts.status().active) {
      if (a.kind === 'question') continue; // the question itself is relayed above
      if (INFO_ONLY_ALERTS.has(a.kind)) continue; // nothing to answer (owner 2026-12-29: the session-start notice read like a question)
      if (!older(a.raisedAt, opts.alertsAfterSec ?? 600)) continue;
      items.push({ id: `a-${a.id}`, kind: 'alert', title: 'AutoApply needs you', text: a.text, since: a.raisedAt, speech: `AutoApply needs you. ${a.text} Say okay when you have seen it.`, answerable: true });
    }
    if (this.agent && older(this.agent.since, opts.agentAfterSec ?? 600)) {
      items.push({ id: `c-${this.agent.since}`, kind: 'agent', title: 'Claude Code is waiting for you', text: this.agent.message, since: this.agent.since, speech: `Claude Code on the PC is waiting for you. ${this.agent.message.slice(0, 300)}. Please answer it on the PC.`, answerable: false });
    }
    return { items, at: new Date().toISOString() };
  }

  /**
   * Owner request 2026-12-29: answer a relayed item from the phone, by voice. A form question takes the spoken text
   * (matched to an option when it has options; "skip" leaves it to the default); an alert is acknowledged like
   * "I'm here" on the board. The reply's `say` is read back on the phone.
   */
  async answer(id: string, spoken: string): Promise<{ ok: boolean; say: string; answer?: string }> {
    const r = await this.answerInner(id, spoken);
    if ((id.startsWith('q-') || id.startsWith('test-')) && r.say) this.remember(id, 'phone', r.say);
    if (r.ok && this.talk?.id === id) this.talk = null;
    return r;
  }

  private async answerInner(id: string, spoken: string): Promise<{ ok: boolean; say: string; answer?: string }> {
    // const text = String(spoken || '').trim();
    const phoneSaid = this.talk?.id === id ? [...this.talk.turns].reverse().find((t) => t.who === 'phone')?.text : undefined;
    const text = stripPhoneEcho(String(spoken || '').trim(), phoneSaid);
    // Not English: background (TV, a video, people nearby). Say nothing, take nothing, keep listening.
    if (isBackgroundSpeech(text)) return { ok: false, say: '' };
    if (id.startsWith('q-')) {
      const q = this.easyApply.getState().pendingQuestion;
      if (!q || `q-${q.id}` !== id) return { ok: false, say: 'That question is no longer waiting. It was answered or it timed out.' };
      if (!text) return { ok: false, say: 'I did not hear an answer. Please try again.' };
      const questionSpeech = `${q.question.replace(/[*]+$/, '')}.${q.options?.length ? ` The choices are: ${q.options.slice(0, 6).join('; ')}.` : ''}${q.suggested ? ` My suggestion is ${q.suggested}.` : ''}`;
      if (REPEAT_RE.test(text)) return { ok: false, say: `The question is: ${questionSpeech}` };
      // Second step: the owner confirms (or rejects) the answer that was read back.
      if (this.toConfirm?.id === id) {
        const pending = this.toConfirm;
        if (YES_RE.test(text)) {
          this.toConfirm = null;
          const r = this.easyApply.answerQuestion(q.applicationId, q.id, pending.answer);
          if (!r.ok) return { ok: false, say: r.error || 'The PC did not take that answer.' };
          return { ok: true, answer: pending.answer ?? undefined, say: pending.answer ? `Sent. Answered ${pending.answer}.` : 'Okay, skipped. The default is used.' };
        }
        this.toConfirm = null;
        if (NO_RE.test(text)) return { ok: false, say: `Okay, not sent. ${questionSpeech} Please say the answer again.` };
        // Anything else is taken as a new answer and read back again (below).
      }
      // Conversation (2026-12-29): the local model reads everything said about this question and settles on the final
      // answer, or talks back. The settled answer is still read back and needs "yes" before it goes into the form.
      this.remember(id, 'owner', text);
      // A spoken number for a number question is taken as said (corrections like "4, not 5" included), no model guess.
      const said = !q.options?.length && wantsNumber(q.question, q.type) ? correctedNumber(text) : null;
      if (said) {
        this.toConfirm = { id, answer: said };
        return { ok: false, answer: said, say: `I understood your answer as: ${said}. Say yes to send it, or tell me the right answer.` };
      }
      const c = await this.converse(q, id);
      if (c?.action === 'reply') return { ok: false, say: c.say };
      if (c?.action === 'propose' && c.answer) {
        this.toConfirm = { id, answer: c.answer };
        return { ok: false, answer: c.answer, say: `I understood your answer as: ${c.answer}. Say yes to send it, or tell me the right answer.` };
      }
      // Local model off or failed: the plain rules below.
      let answer: string | null = text;
      if (/^(skip|skip it|leave it|default|use the default|use your suggestion|go with (the|your) suggestion|suggested)$/i.test(text)) {
        answer = /sugges/i.test(text) && q.suggested ? q.suggested : null;
      } else if (/^(yes|yeah|ok|okay)$/i.test(text) && q.suggested && !q.options?.length) {
        answer = q.suggested;
      } else if (q.options?.length) {
        const m = matchSpokenOption(text, q.options);
        if (!m) return { ok: false, say: `I heard "${text}", which is not one of the choices. The choices are: ${q.options.slice(0, 6).join('; ')}. Please say one of them.` };
        answer = m;
      } else if (wantsNumber(q.question, q.type)) {
        const n = spokenNumber(text);
        if (n === null) return { ok: false, say: `I heard "${text}", but this question needs a number. ${questionSpeech} Please say a number.` };
        answer = n;
      }
      // Before 2026-12-29 the answer went into the form at once:
      // const r = this.easyApply.answerQuestion(q.applicationId, q.id, answer);
      // if (!r.ok) return { ok: false, say: r.error || 'The PC did not take that answer.' };
      // return { ok: true, answer: answer ?? undefined, say: answer ? `Got it. Answered ${answer}.` : 'Okay, skipped. The default is used.' };
      this.toConfirm = { id, answer };
      return { ok: false, answer: answer ?? undefined, say: answer ? `I heard: ${answer}. Say yes to send it, or say the answer again.` : 'You said skip. Say yes to skip it, or say the answer.' };
    }
    if (id.startsWith('a-')) {
      this.alerts.ack();
      return { ok: true, say: 'Okay, noted.' };
    }
    // if (id.startsWith('test-')) return { ok: true, say: text ? `I heard: ${text}. Voice answers work.` : 'I did not hear anything.' };
    // Test voice, first version (2026-12-29, rules only):
    // // Test voice (2026-12-29): the same steps as a real question (repeat, read-back, "yes"), with nothing sent anywhere.
    // if (id.startsWith('test-')) {
    //   if (!text) return { ok: false, say: 'I did not hear anything. Please try again.' };
    //   if (REPEAT_RE.test(text)) return { ok: false, say: 'The test question is: how many years of experience do you have? Say a number.' };
    //   if (this.toConfirm?.id === id) {
    //     const pending = this.toConfirm;
    //     this.toConfirm = null;
    //     if (YES_RE.test(text)) return { ok: true, say: `Test passed. On a real question I would now send ${pending.answer}. Voice answers work.` };
    //     if (NO_RE.test(text)) return { ok: false, say: 'Okay, not sent. Say the number again.' };
    //   }
    //   const n = spokenNumber(text);
    //   if (n === null) return { ok: false, say: `I heard "${text}", but the test question needs a number. How many years of experience do you have?` };
    //   this.toConfirm = { id, answer: n };
    //   return { ok: false, say: `I heard: ${n}. Say yes to send it, or say the number again.` };
    // }
    // Test voice (2026-12-29): the same conversation as a real question, on a practice question; nothing is sent anywhere.
    if (id.startsWith('test-')) {
      const practice = { question: 'How many years of experience do you have as a software developer?', type: 'number', company: 'a practice company' };
      if (!text) return { ok: false, say: 'I did not hear anything. Please try again.' };
      if (REPEAT_RE.test(text)) return { ok: false, say: `The practice question is: ${practice.question}` };
      if (this.toConfirm?.id === id) {
        const pending = this.toConfirm;
        if (YES_RE.test(text)) {
          this.toConfirm = null;
          return { ok: true, say: `Test passed. On a real question I would now send ${pending.answer}. Voice answers work.` };
        }
        this.toConfirm = null;
        if (NO_RE.test(text)) return { ok: false, say: 'Okay, not sent. What is your answer?' };
      }
      this.remember(id, 'owner', text);
      // const c = await this.converse(practice, id);
      // if (c?.action === 'reply') return { ok: false, say: c.say };
      // const n = c?.answer || spokenNumber(text);
      const said = correctedNumber(text);
      const c = said ? null : await this.converse(practice, id);
      if (c?.action === 'reply') return { ok: false, say: c.say };
      const n = said || c?.answer || spokenNumber(text);
      if (!n) return { ok: false, say: `I heard "${text}", but the practice question needs a number. ${practice.question}` };
      this.toConfirm = { id, answer: n };
      return { ok: false, say: `I understood your answer as: ${n}. Say yes to send it, or tell me the right answer.` };
    }
    return { ok: false, say: 'Please answer that one on the PC.' };
  }
}
