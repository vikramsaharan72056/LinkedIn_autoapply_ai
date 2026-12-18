/** Pure helpers for matching questions and options. No I/O, unit-tested. */

const STOP = new Set([
  'please', 'do', 'you', 'have', 'are', 'is', 'the', 'a', 'an', 'of', 'in', 'for', 'to', 'your', 'with', 'how', 'many',
  'what', 'which', 'this', 'that', 'on', 'at', 'be', 'will', 'would', 'can', 'could', 'and', 'or', 'any', 'currently',
  'required', 'optional', 'enter', 'select', 'specify', 'if', 'us', 'we', 'our', 'role', 'position', 'job',
]);

export function normalizeQuestion(q: string): string {
  return (q || '')
    .toLowerCase()
    .replace(/\(required\)|\*|required|optional/gi, ' ')
    .replace(/[^a-z0-9+#./ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokens(q: string): string[] {
  return normalizeQuestion(q)
    .split(' ')
    .filter((t) => t && !STOP.has(t));
}

export function similarity(a: string, b: string): number {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  return inter / union;
}

export interface MatchCandidate<T> {
  question: string;
  value: T;
}

/** Finds the best question match above the threshold. */
export function bestMatch<T>(question: string, candidates: MatchCandidate<T>[], threshold = 0.6): { value: T; score: number; question: string } | null {
  const nq = normalizeQuestion(question);
  let best: { value: T; score: number; question: string } | null = null;
  for (const c of candidates) {
    const nc = normalizeQuestion(c.question);
    if (!nc) continue;
    let score = 0;
    if (nc === nq) score = 1;
    else if (nq.includes(nc) || nc.includes(nq)) score = 0.85;
    else score = similarity(question, c.question);
    if (score >= threshold && (!best || score > best.score)) {
      best = { value: c.value, score, question: c.question };
    }
  }
  return best;
}

const YES = /^(yes|y|true|i do|i am|i have|agree)\b/i;
const NO = /^(no|n|false|i do not|i don't|i am not|i have not|i haven't|disagree)\b/i;
const PLACEHOLDER = /^(select an option|select( one)?|choose( one)?|please select( one)?|select \w+|choose \w+|month|year|day|none|--|-)\s*$/i;

export function isPlaceholderOption(opt: string): boolean {
  return PLACEHOLDER.test((opt || '').trim());
}

/** Maps a desired answer to one of the allowed options, or null. */
export function pickOption(options: string[], desired: string): string | null {
  const opts = options.filter((o) => !isPlaceholderOption(o));
  if (opts.length === 0) return null;
  const d = (desired || '').trim();
  if (!d) return null;
  const dl = d.toLowerCase();

  const exact = opts.find((o) => o.trim().toLowerCase() === dl);
  if (exact) return exact;

  // A bare number ("3", "3.5") must never be matched by text prefix ("3" -> "30+ years"): go straight
  // to the numeric logic, preferring an option that names exactly that number ("3 years").
  const numericDesired = /^[0-9]+([.][0-9]+)?$/.test(d);
  if (numericDesired) {
    const want = parseFloat(d);
    const single = opts.find((o) => {
      const nums = (o.match(/[0-9]+([.][0-9]+)?/g) || []).map(Number);
      return nums.length === 1 && nums[0] === want && !/[+]|more|above|over|greater|less|under|below/i.test(o);
    });
    if (single) return single;
  }

  // Negatives first: "I do not" must not be read as "I do".
  if (!numericDesired && NO.test(d)) {
    const n = opts.find((o) => /^no\b/i.test(o.trim()));
    if (n) return n;
  }
  if (!numericDesired && YES.test(d)) {
    const y = opts.find((o) => /^yes\b/i.test(o.trim()));
    if (y) return y;
  }

  if (!numericDesired) {
    const starts = opts.find((o) => o.trim().toLowerCase().startsWith(dl));
    if (starts) return starts;
    const contains = opts.find((o) => o.toLowerCase().includes(dl));
    if (contains) return contains;
    const reverse = opts.find((o) => dl.includes(o.toLowerCase()) && o.length > 2);
    if (reverse) return reverse;
  }

  // Numeric: pick the option whose range contains the number, else nearest.
  const num = parseFloat(d.replace(/[^0-9.]/g, ''));
  if (!isNaN(num)) {
    let bestOpt: string | null = null;
    let bestDist = Infinity;
    for (const o of opts) {
      const nums = (o.match(/\d+(\.\d+)?/g) || []).map(Number);
      if (nums.length === 0) continue;
      const plus = /\+|more|above|over|greater/i.test(o);
      const lo = Math.min(...nums);
      const hi = plus ? Infinity : Math.max(...nums);
      if (num >= lo && num <= hi) return o;
      const dist = Math.min(Math.abs(num - lo), Math.abs(num - (hi === Infinity ? lo : hi)));
      if (dist < bestDist) {
        bestDist = dist;
        bestOpt = o;
      }
    }
    if (bestOpt) return bestOpt;
  }

  // Token overlap as a last resort.
  let best: string | null = null;
  let bestScore = 0;
  for (const o of opts) {
    const s = similarity(o, d);
    if (s > bestScore) {
      bestScore = s;
      best = o;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

export const DECLINE_PATTERNS = /prefer not|don't wish|do not wish|decline|rather not|not to answer|not specified/i;

export function declineOption(options: string[]): string | null {
  return options.find((o) => DECLINE_PATTERNS.test(o)) || null;
}

/** Extracts "X" from "years of experience with X" style labels. */
export function extractSkillFromLabel(label: string): string | null {
  const l = (label || '').toLowerCase();
  const patterns = [
    /experience (?:do you have )?(?:with|in|using|on) ([a-z0-9+#./ -]+?)(?:\?|$|\(|,| development| programming| framework)/,
    /years? (?:of )?(?:work |professional |hands[- ]on )?experience (?:do you have )?(?:with|in|using|on) ([a-z0-9+#./ -]+?)(?:\?|$|\()/,
    /(?:work|professional|hands[- ]on) experience (?:in|with) ([a-z0-9+#./ -]+?)(?:\?|$|\()/,
    /^([a-z0-9+#./ -]+?) experience(?: \(years\))?\??$/,
  ];
  // "total / overall experience" is not a per-skill question.
  if (/\b(total|overall)\b/.test(l) && !/\b(with|using|in)\s+[a-z]/.test(l)) return null;
  for (const p of patterns) {
    const m = l.match(p);
    if (m && m[1]) {
      const skill = m[1].replace(/\b(the|a|an|do you have|total|overall)\b/g, '').replace(/\s+/g, ' ').trim();
      if (skill && !/^(total|overall|work|professional|software|relevant)$/.test(skill)) return skill;
    }
  }
  return null;
}
