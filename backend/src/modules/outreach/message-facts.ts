/**
 * Fact checks on HR messages before they leave, and name matching for finding a contact.
 * Pure functions, tested in message-facts.spec.ts.
 */

/** The owner's notice period as one sentence: "I can join immediately." or "I can join within 15 days." */
export function noticeSentence(days: number | null | undefined): string {
  return !days || days <= 0 ? 'I can join immediately.' : `I can join within ${days} days.`;
}

// Sentences that state a notice period or joining time ("My notice period is 30 days.", "I can join within 30 days.",
// "I am serving my notice period", "available to join in 2 weeks").
const NOTICE_SENTENCE =
  /[^.!?\n]*\b(notice period|serving (my |a )?notice|join (with)?in \d+\s*(days?|weeks?|months?)|join (immediately|right away)|available to join|immediate joiner)\b[^.!?\n]*[.!?]?/gi;

/**
 * Rewrite every notice-period statement to the owner's profile value (2026-11-12: a 9 Nov draft saying
 * "My notice period is 30 days" was auto-sent to MantriAI although the profile says immediate).
 * The first statement is replaced; any further ones are removed.
 */
export function fixNotice(text: string, days: number | null | undefined): { text: string; changed: boolean } {
  const want = noticeSentence(days);
  let seen = false;
  const out = (text || '').replace(NOTICE_SENTENCE, (m) => {
    const lead = m.match(/^\s*/)?.[0] || '';
    if (seen) return '';
    seen = true;
    return `${lead}${want}`;
  });
  const tidy = out.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n');
  return { text: tidy, changed: tidy !== (text || '') };
}

const norm = (s: string) =>
  (s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9. ]+/g, ' ')
    .trim();

/**
 * Does a search ("Bibi Hajeera", "hajeera") name this contact? LinkedIn often shows surnames as an initial
 * ("Bibi H."), so an initial matches any word starting with that letter. Every query word must match one name word.
 */
export function nameMatches(query: string, name: string, extra = ''): boolean {
  const q = norm(query).split(/\s+/).filter(Boolean);
  if (!q.length) return false;
  const words = norm(name).split(/\s+/).filter(Boolean);
  const hay = norm(extra);
  return q.every((t) => {
    const tw = t.replace(/\.$/, '');
    return (
      words.some((w) => {
        const ww = w.replace(/\.$/, '');
        if (ww === tw) return true;
        // "H." or "H" in the stored name stands for any surname starting with H, and the other way round.
        if (ww.length === 1 && tw.startsWith(ww)) return true;
        if (tw.length === 1 && ww.startsWith(tw)) return true;
        return tw.length >= 3 && ww.startsWith(tw);
      }) || (tw.length >= 3 && hay.includes(tw))
    );
  });
}
