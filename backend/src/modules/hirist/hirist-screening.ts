import { isAbroad } from '../local-judge/remote-abroad';

/**
 * Composes answers to Hirist's free-text recruiter screening questions from the master resume alone
 * (its CANDIDATE FACTS block, the "Years by technology" line and the experience / project bullets).
 * No model is called (owner rule): a question the facts cannot cover returns a low-confidence
 * fallback, which the engine holds for the owner instead of submitting.
 */

export interface ComposedAnswer {
  answer: string;
  confidence: number;
  note: string;
}

const ALIASES: Record<string, string> = {
  node: 'Node.js',
  nodejs: 'Node.js',
  'node.js': 'Node.js',
  'node js': 'Node.js',
  react: 'React',
  reactjs: 'React',
  'react.js': 'React',
  'react js': 'React',
  javascript: 'JavaScript',
  nestjs: 'NestJS',
  'nest.js': 'NestJS',
  typescript: 'TypeScript',
  nextjs: 'Next.js',
  'next.js': 'Next.js',
  python: 'Python',
  fastapi: 'FastAPI',
  django: 'Django',
  flask: 'Flask',
  aws: 'AWS',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  mongo: 'MongoDB',
  mongodb: 'MongoDB',
  redis: 'Redis',
  llm: 'LLM / Generative AI',
  llms: 'LLM / Generative AI',
  'generative ai': 'LLM / Generative AI',
  genai: 'LLM / Generative AI',
  'gen ai': 'LLM / Generative AI',
  openai: 'LLM / Generative AI',
  docker: 'Docker',
  rag: 'RAG',
  langchain: 'LangChain',
  kafka: 'Kafka',
  kubernetes: 'Kubernetes',
  k8s: 'Kubernetes',
  java: 'Java',
  angular: 'Angular',
  rust: 'Rust',
  'spring boot': 'Spring Boot',
  terraform: 'Terraform',
  azure: 'Azure',
  graphql: 'GraphQL',
  express: 'Express',
  expressjs: 'Express',
  'express.js': 'Express',
  'ci/cd': 'CI/CD',
  'ci cd': 'CI/CD',
  cicd: 'CI/CD',
  microservices: 'microservices',
  'rest api': 'REST APIs',
  'rest apis': 'REST APIs',
  'restful': 'REST APIs',
  websocket: 'WebSockets',
  websockets: 'WebSockets',
};

const EVIDENCE_WORDS = ['auth', 'authentication', 'jwt', 'oauth', 'middleware', 'logging', 'exception', 'error handling', 'migration', 'optimi', 'performance', 'tuning', 'index', 'pipeline', 'deploy', 'docker', 'ci/cd', 'aws', 'lambda', 's3', 'ec2', 'queue', 'kafka', 'redis', 'cache', 'websocket', 'realtime', 'microservice', 'test', 'agent', 'rag', 'llm', 'prompt', 'vector', 'embedding', 'scal', 'latency', 'security', 'schema', 'api', 'webhook', 'cron', 'stripe', 'payment'];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s: string) => new RegExp(`(?<![a-z0-9])${esc(s.toLowerCase())}(?![a-z0-9])`, 'i');

export class ScreeningComposer {
  readonly yearsByTech = new Map<string, number>();
  readonly noProduction: string[] = [];
  readonly facts: Record<string, string> = {};
  readonly bullets: string[] = [];
  readonly summary: string;

  constructor(private readonly master: string) {
    const text = master.replace(/\r\n/g, '\n');
    const line = (prefix: RegExp): string => {
      const m = text.split('\n').find((l) => prefix.test(l.trim()));
      return m ? m.replace(prefix, '').trim() : '';
    };
    const years = line(/^Years by technology:\s*/i);
    const [known, noProd] = years.split(/\.\s*No production experience with\s*/i);
    for (const part of (known || '').split(',')) {
      const m = part.trim().replace(/\.$/, '').match(/^(.+?)\s+(\d+(?:\.\d+)?)$/);
      if (m) this.yearsByTech.set(m[1].trim(), parseFloat(m[2]));
    }
    if (noProd) this.noProduction.push(...noProd.replace(/\.$/, '').split(/,|\band\b/).map((s) => s.trim()).filter(Boolean));
    this.facts.total = line(/^Total professional experience:\s*/i);
    this.facts.location = line(/^Location:\s*/i);
    this.facts.notice = line(/^Notice period:\s*/i);
    // Current and expected CTC share one line in the master: split them at their labels.
    const ctc = text.match(/Current CTC:\s*(.+?)\.?\s*(?=Expected CTC:|\n|$)/i);
    const ectc = text.match(/Expected CTC:\s*(.+?)\.?\s*(?=\n|$)/i);
    this.facts.ctc = ctc ? ctc[1].trim() : '';
    this.facts.ectc = ectc ? ectc[1].trim() : '';
    this.facts.authorisation = line(/^Work authori[sz]ation:\s*/i);
    this.facts.hours = line(/^Working hours:\s*/i);
    this.facts.education = line(/^Education:\s*/i);
    // The AI-tooling fact is written in the third person; answers are in the first person.
    this.facts.ai = line(/^AI tooling:\s*/i)
      .replace(/^uses\b/i, 'I use')
      .replace(/;\s*has shipped\b/i, '; I have shipped')
      .replace(/;\s*comfortable\b/i, '; I am comfortable')
      .replace(/\bhas (deployed|built|shipped)\b/gi, 'have $1');
    for (const l of text.split('\n')) {
      const m = l.match(/^\s*[-•*▪]\s+(.{40,420})$/);
      if (!m) continue;
      const b = m[1].trim();
      // Sentences only: skip stack / tech lists ("Stack: Python · FastAPI · ...") and other label lines.
      if (/^(stack|tech(nologies)?|tools?|context|url|link|role|duration|location)\s*:/i.test(b)) continue;
      if ((b.match(/·/g) || []).length > 3) continue;
      this.bullets.push(b);
    }
    const sum = text.match(/PROFESSIONAL SUMMARY\s*\n([\s\S]*?)\n\s*\n/i);
    this.summary = (sum ? sum[1] : '').replace(/\s+/g, ' ').trim();
  }

  /** Technologies the question names, as the master's canonical names (deduplicated, question order). */
  techsIn(question: string): string[] {
    const l = question.toLowerCase();
    const out: string[] = [];
    const keys = Object.keys(ALIASES).sort((a, b) => b.length - a.length);
    for (const k of keys) {
      if (word(k).test(l)) {
        const canon = ALIASES[k];
        if (!out.includes(canon)) out.push(canon);
      }
    }
    return out;
  }

  private yearsFor(tech: string): number | null {
    const t = tech.toLowerCase();
    for (const [name, y] of this.yearsByTech) {
      const n = name.toLowerCase();
      // "LLM / Generative AI" also answers for "LLM"; otherwise names match whole ("Go" must not match "MongoDB").
      if (n === t || n.split(/\s*\/\s*/).includes(t)) return y;
    }
    if (/^(express|rest apis|microservices|websockets|graphql)$/i.test(tech)) return this.yearsFor('Node.js');
    if (/^ci\/cd$/i.test(tech)) return this.yearsFor('Docker');
    return null;
  }

  private isNoProduction(tech: string): boolean {
    const t = tech.toLowerCase();
    return this.noProduction.some((n) => n.toLowerCase() === t || t.split(/\s*\/\s*/).includes(n.toLowerCase()));
  }

  /** Up to n master bullets that mention the techs or the question's evidence words, best first. */
  private evidence(question: string, techs: string[], n = 2): string[] {
    const l = question.toLowerCase();
    const wants = EVIDENCE_WORDS.filter((w) => l.includes(w));
    const aliases = Object.entries(ALIASES).filter(([, canon]) => techs.includes(canon)).map(([k]) => k);
    const scored = this.bullets
      .map((b) => {
        const bl = b.toLowerCase();
        let score = 0;
        for (const a of aliases) if (word(a).test(bl)) score += 3;
        for (const w of wants) if (bl.includes(w)) score += 2;
        if (/\d/.test(b)) score += 1;
        return { b, score };
      })
      .filter((x) => x.score >= 3)
      .sort((p, q) => q.score - p.score);
    const out: string[] = [];
    for (const { b } of scored) {
      if (out.length >= n) break;
      if (!out.some((o) => o.slice(0, 40) === b.slice(0, 40))) out.push(b);
    }
    return out;
  }

  /** Terms inside a parenthesis in the question that the master resume actually mentions ("Hooks, Redux/RTK, TypeScript"). */
  private namedTermsPresent(question: string): string[] {
    const m = question.match(/\(([^)]{3,160})\)/);
    if (!m) return [];
    const ml = this.master.toLowerCase();
    return m[1]
      .split(/,|\/|\band\b|\bor\b|;/)
      .map((s) => s.trim())
      .filter((s) => s.length > 1 && s.length < 40 && !/^e\.?g\.?$/i.test(s))
      .filter((s) => ml.includes(s.toLowerCase()) || (s.toLowerCase() === 'hooks' && /react/i.test(ml)) || (/^redux/i.test(s) && /redux/i.test(ml)));
  }

  /** Prose questions deserve the composer even when a resolver found a short numeric answer. */
  isProse(question: string): boolean {
    const l = question.toLowerCase();
    return /\b(which|what kind|what type|describe|explain|tell|briefly|share|walk|elaborate|how (do|have|did|would) you)\b/.test(l) || question.length > 70;
  }

  compose(question: string, maxLen = 500): ComposedAnswer | null {
    const q = question.replace(/^\s*\d+[.)]\s*/, '').replace(/\*/g, '').trim();
    const l = q.toLowerCase();
    const fact = (text: string, note: string, confidence = 0.9): ComposedAnswer | null => (text ? { answer: this.trim(text, maxLen), confidence, note } : null);

    if (/last working day|serving (your )?notice|have you resigned|already resigned|relieving date/.test(l)) return null; // no master fact: the owner's own answer decides
    const lakhs = /\b(lacs?|lakhs?|lpa|lac)\b/.test(l);
    const firstNumber = (s: string) => (s.match(/(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*LPA/i) || [])[1] || '';
    if (/^\s*ctc\s*[?:.]?\s*$/.test(l) || /\bcctc\b|current ctc|current salary|current compensation|current package|present ctc|current pay/.test(l)) return fact(lakhs ? firstNumber(this.facts.ctc) || this.facts.ctc : this.facts.ctc, 'current CTC from the master facts');
    if (/\bectc\b|expected ctc|expected salary|expected compensation|expected package|salary expectation|ctc expectation/.test(l)) return fact(lakhs ? firstNumber(this.facts.ectc) || this.facts.ectc : this.facts.ectc, 'expected CTC from the master facts');
    if (/notice period|\bnotice\b|how soon can you join|joining (time|period)|when can you join|availability to join|earliest joining|date of joining|\bdoj\b/.test(l)) {
      // "Notice period in Days?" (TAAS 9 Dec 2026) wants the number first.
      if (/\bin days\b|\(days\)|number of days|how many days/.test(l) && /immediate/i.test(this.facts.notice)) return fact('0 days (available immediately).', 'notice period from the master facts');
      return fact(this.facts.notice, 'notice period from the master facts');
    }
    // Willing to work from the office / on-site (Workplace 7 Dec 2026 got the resume summary): yes within India,
    // remote only abroad (owner rule 2026-12-07).
    if (/\b(willing|open|comfortable|okay|ok|able|ready|fine)\b[^?]{0,60}\b(work(ing)? from (the )?office|wfo|on-?site|in-office|hybrid|from (the )?office)\b/.test(l)) {
      if (isAbroad(q)) return fact('No. Outside India I am looking for remote (work-from-home) roles only.', 'abroad rule from the master facts');
      return fact('Yes. I am happy to work from the office (on-site or hybrid) anywhere in India and can relocate for it.', 'on-site availability from the master facts');
    }
    if (/relocat/.test(l)) return fact(this.facts.location ? `Yes, open to relocation within India (including on-site roles). Currently based in ${this.facts.location.split('.')[0]}.` : '', 'relocation from the master facts');
    if (/current location|\blocation\b|where are you (based|located|staying)|which city|based out of|current city|preferred location|residing/.test(l)) return fact(this.facts.location, 'location from the master facts');
    if (/work authori|\bvisa\b|sponsorship|citizenship|legally (authori|allowed|eligible)/.test(l)) return fact(this.facts.authorisation, 'work authorisation from the master facts');
    if (/night shift|\bshifts?\b|working hours|time ?zone|overlap|us hours|rotational/.test(l)) return fact(this.facts.hours, 'working hours from the master facts');
    if (/\b(ai|llm|gen ?ai)\b.*\b(assistants?|tools?)\b|copilot|chatgpt|cursor|\bclaude\b|amazon q|windsurf|coding assistant/.test(l)) {
      const ev = this.evidence(q, ['LLM / Generative AI', 'RAG'], 1);
      return fact([`Yes. ${this.facts.ai}`, ev.length ? `For example: ${ev[0]}` : ''].filter(Boolean).join(' '), 'AI tooling from the master facts', 0.85);
    }
    if (/\b(education|degree|qualification|graduat|college|university|b\.?tech|b\.?e\b|cs degree|computer science)\b/.test(l)) return fact(this.facts.education, 'education from the master facts');

    const techs = this.techsIn(q);
    const experienceQ = /experience|years|yrs|worked|hands-on|built|implemented|used|familiar|proficien|exposure|knowledge|skills?/.test(l);
    if (!techs.length && /\b(total|overall)\b/.test(l) && experienceQ) return fact(this.facts.total, 'total experience from the master facts');

    if (techs.length || experienceQ) {
      const parts: string[] = [];
      const yesNo = /^(have|do|are|can|did|would|were|is|has)\b/.test(l);
      const known = techs.filter((t) => this.yearsFor(t) !== null && !this.isNoProduction(t));
      const noProd = techs.filter((t) => this.isNoProduction(t));
      if (yesNo) parts.push(known.length || !techs.length ? 'Yes.' : noProd.length ? 'Not in production so far.' : 'Yes.');
      if (known.length) {
        const byYears = new Map<number, string[]>();
        for (const t of known) {
          const y = this.yearsFor(t)!;
          byYears.set(y, [...(byYears.get(y) || []), t]);
        }
        const groups = [...byYears.entries()].sort((a, b) => b[0] - a[0]).map(([y, ts]) => `${y} years with ${this.list(ts)}`);
        parts.push(`I have about ${groups.join(', ')}.`);
      } else if (!techs.length && this.facts.total) {
        parts.push(`${this.facts.total.replace(/\s*\(.*$/, '')} of professional full stack experience.`);
      }
      const named = this.namedTermsPresent(q);
      if (named.length) parts.push(`I regularly use ${this.list(named)}.`);
      const ev = this.evidence(q, techs.length ? techs : ['Node.js', 'React', 'Python'], 2);
      if (ev.length) parts.push(`For example: ${ev.join(' ')}`);
      if (noProd.length) parts.push(`I have not used ${this.list(noProd)} in production; I know the concepts and would ramp up quickly.`);
      const answer = this.trim(parts.join(' '), maxLen);
      if (known.length || ev.length) return { answer, confidence: ev.length ? 0.8 : 0.7, note: `composed from the master resume (${[...known, ...noProd].join(', ') || 'experience'})` };
      if (answer.length > 40) return { answer, confidence: 0.55, note: 'composed from the master resume (generic)' };
    }

    if (this.isProse(q) && this.summary) return { answer: this.trim(this.summary, maxLen), confidence: 0.4, note: 'fallback: professional summary; needs the owner\'s check' };
    return null;
  }

  /** For choice questions: the option matching the master facts (notice period, relocation yes/no), else null. */
  pickOption(question: string, options: string[]): ComposedAnswer | null {
    const l = question.toLowerCase();
    const opts = options.map((o) => o.trim()).filter(Boolean);
    if (!opts.length) return null;
    if (/notice/.test(l)) {
      const m = this.facts.notice.match(/(\d+)\s*-\s*(\d+)\s*days/i) || this.facts.notice.match(/(\d+)\s*days/i);
      const target = m ? Math.max(...m.slice(1).map(Number).filter((n) => !isNaN(n))) : /immediate/i.test(this.facts.notice) ? 0 : 30;
      const daysOf = (o: string) => {
        const ol = o.toLowerCase();
        if (/immediate/.test(ol)) return 0;
        const n = parseFloat((ol.match(/(\d+(?:\.\d+)?)/) || [])[1] || 'NaN');
        if (isNaN(n)) return NaN;
        const unit = /month/.test(ol) ? 30 : /week/.test(ol) ? 7 : 1;
        return /more than|above|over|\+/.test(ol) ? n * unit + 1 : n * unit;
      };
      const fits = opts.map((o) => ({ o, d: daysOf(o) })).filter((x) => !isNaN(x.d) && x.d >= target).sort((a, b) => a.d - b.d);
      if (fits.length) return { answer: fits[0].o, confidence: 0.9, note: `notice ${this.facts.notice.split(';')[0]}` };
    }
    if (/relocat|willing to (move|work from)|residing in|based in|work from office|on-?site/.test(l)) {
      const yes = opts.find((o) => /^yes\b/i.test(o));
      if (yes) return { answer: yes, confidence: 0.9, note: 'open to relocation / on-site (master facts)' };
    }
    return null;
  }

  private list(items: string[]): string {
    const u = items.filter((x, i) => items.indexOf(x) === i);
    return u.length <= 1 ? u.join('') : `${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`;
  }

  /** Cut at a sentence end (else a word) under the limit; make sure it ends with punctuation. */
  private trim(text: string, maxLen: number): string {
    let t = text.replace(/\s+/g, ' ').trim();
    if (t.length > maxLen) {
      const cut = t.slice(0, maxLen - 1);
      const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
      t = end > maxLen * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '');
    }
    if (!/[.!?]$/.test(t)) t += '.';
    return t;
  }
}
