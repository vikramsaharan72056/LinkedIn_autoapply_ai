/**
 * Owner 2026-12-31 ("make it via the AI layer, so that AI can check the question, understand the question, find the
 * answer, and then make the answer as per the requirement"): when a known fact (profile, answer bank, the owner's own
 * answer) is rejected only for its FORM — two words in a box that wants sentences — the local model rewrites the fact
 * to fit the field instead of the question going to the owner's phone. The model may change wording only: the
 * rewrite must not add a number, date, link or claim that the fact does not hold (checked here), and it passes the
 * same guardrails again.
 */

/** Guardrail reasons that are about the shape of the answer, not about whether it is true. */
export function isFormatOnlyRejection(why: string | null | undefined): boolean {
  return /word answer to a question that needs sentences/i.test(why || '');
}

/** Sources whose answers are the owner's facts (never the model's guesses). */
export function isGroundedSource(source: string | undefined): boolean {
  return /^(profile|answer-bank|user|history|work-history|master)$/i.test(source || '');
}

const NUM = /\d+(?:[.,]\d+)?/g;
const URL = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/gi;

/**
 * Does the rewrite only re-word the fact? Every number, month and link in it must already be in the fact, and it
 * must not turn a "no"/"not" fact into a yes or the other way round.
 */
export function rewriteIsGrounded(fact: string, rewrite: string): boolean {
  const f = (fact || '').toLowerCase();
  const r = (rewrite || '').toLowerCase();
  if (!r.trim()) return false;
  const fNums = new Set((f.match(NUM) || []).map((n) => n.replace(',', '.')));
  if ((r.match(NUM) || []).some((n) => !fNums.has(n.replace(',', '.')))) return false;
  const fMonths = new Set((f.match(MONTH) || []).map((m) => m.slice(0, 3)));
  if ((r.match(MONTH) || []).some((m) => !fMonths.has(m.slice(0, 3)))) return false;
  if ((r.match(URL) || []).some((u) => !f.includes(u))) return false;
  const neg = (s: string) => /^\s*no\b|\bnot\b|\bnever\b|\bcannot\b|\bcan't\b|\bdon't\b/.test(s);
  if (neg(f) !== neg(r) && !/\bno notice period\b|\bnot serving\b/.test(r)) return false;
  return true;
}

/** The prompt for the local model: question, field, fact; JSON {"answer": "..."} back. */
export function reshapePrompt(question: string, fieldType: string | undefined, maxLength: number | undefined, fact: string): string {
  return [
    'You fill in a job application form for the candidate.',
    `Question on the form: "${question}"`,
    `Field: ${fieldType || 'text'}${maxLength ? `, at most ${maxLength} characters` : ''}. The form expects a full answer (one or two complete sentences).`,
    `The candidate's answer, which is true and complete: "${fact}"`,
    'Rewrite that answer as one or two natural, complete sentences that answer the question directly.',
    'Use ONLY the information in the candidate\'s answer: add no numbers, dates, companies, skills, links or claims.',
    'Reply as JSON: {"answer": "<the sentences>"}',
  ].join('\n');
}

/** A fixed wording when the model is unavailable, for the facts that are asked most. */
export function templateReshape(question: string, fact: string): string | null {
  const q = (question || '').toLowerCase();
  const f = (fact || '').trim();
  if (/\bnotice\b|when can you (join|start)|how soon|joining|start date|available to (join|start)/.test(q) && /immediate/i.test(f)) {
    return 'I am available to join immediately; I have no notice period to serve.';
  }
  return f ? `My answer: ${f.replace(/[.\s]+$/, '')}.` : null;
}

/**
 * Is this fact an answer to this kind of question? Notice / start-date questions need an availability fact
 * ("Immediately available", "15 days"), never a job's dates or a bare "Yes" (JDE Peet's 2026-12-31).
 * strict=true: the candidate clearly matches the kind (used to prefer it over an earlier, weaker one).
 */
export function fitsQuestionKind(question: string, fact: string, strict = false): boolean {
  const q = (question || '').toLowerCase();
  const f = (fact || '').toLowerCase();
  if (/\bnotice\b|earliest (possible )?(start|joining)|when can you (join|start)|how soon|available to (join|start)|start date|joining date/.test(q)) {
    if (/\bpresent\b|\b(19|20)\d{2}\s*[-–]/.test(f) || /^\s*(yes|no)\s*$/.test(f)) return false;
    return /immediate|notice|\d+\s*(days?|weeks?|months?)|join|start/.test(f);
  }
  return !strict;
}
