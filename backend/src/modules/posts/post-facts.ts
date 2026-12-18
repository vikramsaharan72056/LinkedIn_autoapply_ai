/**
 * Facts guard for posts written by the local model (owner rule: never invent facts; posts are published
 * without the owner since 2026-11-10, so a made-up number would go out under their name).
 */

/** Numbers in the post that the facts do not contain ("20 minutes", "5 hours" on the 2026-11-10 draft). */
export function ungroundedNumbers(text: string, facts: string): string[] {
  const norm = (s: string) => s.replace(/,/g, '').toLowerCase();
  const factNums = new Set((norm(facts).match(/\d+(?:\.\d+)?/g) || []).map((n) => String(Number(n))));
  const out: string[] = [];
  // Hashtags and links are not claims.
  const body = text.replace(/#\w+/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  for (const m of norm(body).matchAll(/(\d+(?:\.\d+)?)\s*(%|k\b|\+|x\b|ms\b|[a-z]+)?/g)) {
    const n = String(Number(m[1]));
    // Years and tiny counts ("2 things", "1 idea") are wording, not claims.
    if (/^(19|20)\d\d$/.test(n) || Number(n) <= 3) continue;
    if (!factNums.has(n)) out.push(m[0].trim());
  }
  return [...new Set(out)];
}

/** A small model sometimes writes "First comment: ..." into the post itself: move it out. */
export function splitFirstComment(text: string, firstComment?: string): { text: string; firstComment?: string } {
  let comment = firstComment;
  const lines = text.split('\n').filter((line) => {
    const m = line.match(/^\s*first comment\s*:\s*(.*)$/i);
    if (!m) return true;
    if (!comment && m[1].trim()) comment = m[1].trim();
    return false;
  });
  return { text: lines.join('\n').replace(/^\s+/, ''), firstComment: comment };
}
