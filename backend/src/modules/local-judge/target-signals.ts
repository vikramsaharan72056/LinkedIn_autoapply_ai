/**
 * Target-role signals (owner decision 2026-11-25). The career target is a Full Stack AI Engineer role at an AI-first
 * Indian product startup (seed to Series B) paying 18-22 LPA, so the rules judge rewards:
 *  - AI-first roles (title names AI / LLM / GenAI / ML / agents, or a description built on LLM work),
 *  - startups and founding-team roles (seed, Series A/B, YC, ESOPs, early stage),
 * and marks down:
 *  - service / outsourcing / support work (client location, staff augmentation, L1/L2 support, maintenance),
 *  - a stated pay ceiling below the owner's floor.
 * Everything here reads the title and description only; it never invents facts about the company.
 */

export interface TargetSignals {
  parts: [string, number][];
  /** True when the job looks like the target (AI-first role at a startup / product company). */
  target: boolean;
  /** Highest LPA figure the posting states, if any. */
  statedMaxLpa: number | null;
}

const AI_TITLE = /\b(ai|a\.i\.|ml|llm|llms|genai|gen[- ]ai|generative|applied ai|machine learning|agentic|ai agents?|nlp|rag)\b/i;
const AI_TERMS = /\b(llms?|large language models?|rag|retrieval[- ]augmented|langchain|langgraph|llamaindex|embeddings?|vector (db|database|store|search)|pgvector|pinecone|weaviate|qdrant|openai|gpt-?4o?|claude|gemini|prompt engineering|ai agents?|agentic|fine[- ]tun(e|ing))\b/gi;
const STARTUP = /\b(seed[- ](stage|funded|round)|pre[- ]seed|series [abc]\b|pre[- ]series|early[- ]stage|y ?combinator|\byc\b|yc [swf]\d{2}|esops?|venture[- ]backed|backed by (top|leading)|funded startup|ai[- ]first|ai[- ]native|0 to 1|zero to one|founding (team|engineer|member))\b/i;
const FOUNDING_TITLE = /\bfounding\b/i;
const SERVICES = /\b(our client'?s?|for (a|one of our|our) (leading |reputed |esteemed )?(client|mnc)|client location|client site|service[- ]based|it services company|outsourc(ing|ed)|staff augmentation|on (the )?payroll of|third[- ]party payroll|contract to hire|c2h|l1\s*\/?\s*l2|l[12] support|production support|support project|maintenance project|bench)\b/i;
const OWNER_FLOOR_LPA = 15;
const OWNER_TARGET_LPA = 18;

/** Highest LPA / lakh figure stated in the text ("12-18 LPA", "up to 25 lakhs", "₹20L"). */
export function statedMaxLpa(text: string): number | null {
  const t = (text || '').replace(/,/g, '');
  let best: number | null = null;
  const re = /(\d{1,2}(?:\.\d+)?)\s*(?:-|–|to)?\s*(\d{1,2}(?:\.\d+)?)?\s*(?:lpa|lakhs?|lacs?|l\b|lakh per annum)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const n = Number(m[2] || m[1]);
    if (n >= 2 && n <= 99) best = best === null ? n : Math.max(best, n);
  }
  // INR per year ("1800000 per annum", "INR 18,00,000").
  const abs = t.match(/(?:inr|rs\.?|₹)\s*(\d{6,8})\b/i);
  if (abs) {
    const n = Number(abs[1]) / 100000;
    if (n >= 2 && n <= 99) best = best === null ? n : Math.max(best, n);
  }
  return best;
}

export function targetSignals(title: string, jdText: string): TargetSignals {
  const t = title || '';
  const jd = jdText || '';
  const parts: [string, number][] = [];
  const aiTitle = AI_TITLE.test(t);
  const aiTerms = new Set((jd.match(AI_TERMS) || []).map((s) => s.toLowerCase())).size;
  if (aiTitle) parts.push(['AI-first role (title)', 8]);
  else if (aiTerms >= 3) parts.push([`AI work in the description (${aiTerms} LLM terms)`, 5]);
  const startup = STARTUP.test(`${t}\n${jd}`);
  if (startup) parts.push(['startup / founding team', 5]);
  if (FOUNDING_TITLE.test(t)) parts.push(['founding engineer role', 4]);
  const services = SERVICES.test(jd);
  if (services && !startup) parts.push(['service / support work', -8]);
  const max = statedMaxLpa(jd);
  if (max !== null && max < OWNER_FLOOR_LPA) parts.push([`pays at most ${max} LPA (below ${OWNER_FLOOR_LPA})`, -15]);
  else if (max !== null && max >= OWNER_TARGET_LPA) parts.push([`pays up to ${max} LPA`, 4]);
  return { parts, target: (aiTitle || aiTerms >= 3) && (startup || !services), statedMaxLpa: max };
}
