/**
 * Owner request 2026-12-28: a feed post that asks for resumes by email gets an application email drafted by the
 * system itself, through the existing HR-messages email builder (OutreachService.draftPostEmail). These helpers give
 * that builder what a feed post lacks: the master's opening sentence, the post's skills the master also lists, and
 * the contact's first name. Nothing here sends anything.
 */

/** Skills to look for in a post, each with the OCR spellings it shows up as ("Reactjs", "Next js"). */
const SKILLS: [string, RegExp][] = [
  ['React.js', /\breact(\.|\s)?js\b|\breact\b/i],
  ['Next.js', /\bnext(\.|\s)?js\b/i],
  ['Node.js', /\bnode(\.|\s)?js\b/i],
  ['NestJS', /\bnest(\.|\s)?js\b/i],
  ['Express.js', /\bexpress(\.|\s)?(js)?\b/i],
  ['TypeScript', /\btype\s?script\b/i],
  ['JavaScript', /\bjava\s?script\b|\bes6\b/i],
  ['MongoDB', /\bmongo(\s?db)?\b/i],
  ['PostgreSQL', /\bpostgre(s|sql)\b/i],
  ['GraphQL', /\bgraph\s?ql\b/i],
  ['Redux', /\bredux\b/i],
  ['Python', /\bpython\b/i],
  ['FastAPI', /\bfast\s?api\b/i],
  ['Django', /\bdjango\b/i],
  ['AWS', /\baws\b/i],
  ['Docker', /\bdocker\b/i],
  ['LangChain', /\blang\s?chain\b/i],
  ['Tailwind CSS', /\btailwind\b/i],
  ['REST APIs', /\brest(ful)?\s?api/i],
];

const GENERIC_MAILBOX = /^(hr|careers?|jobs?|info|recruit\w*|hiring|talent|contact|admin|resume|cv|apply|team|people|work)$/i;

/** "prachi.parmar@x.com" -> "Prachi"; generic mailboxes (hr@, careers@) -> null. */
export function firstNameFromEmail(email: string): string | null {
  const first = (email.split('@')[0] || '').split(/[._\-+0-9]+/)[0] || '';
  if (first.length < 3 || GENERIC_MAILBOX.test(first)) return null;
  return first[0].toUpperCase() + first.slice(1).toLowerCase();
}

/** Skills the post names that the master resume also lists (never claims a skill the master does not have). */
export function sharedSkills(post: string, master: string): string[] {
  return SKILLS.filter(([, re]) => re.test(post) && re.test(master)).map(([name]) => name);
}

/** The master's opening sentence ("Full Stack Engineer with 4 years (Nov 2022 – present) ..."). */
export function openingSentence(master: string): string {
  const lines = master.split(/\r?\n/).map((l) => l.trim());
  const summary = lines.find((l) => l.length > 120 && /\byears?\b/i.test(l)) || '';
  // Up to the first full stop that ends a sentence ("Node.js" and "Next.js" have dots inside words).
  const m = summary.match(/^.*?\.(?=\s+[A-Z]|$)/);
  return (m ? m[0] : summary).trim();
}

/** "MERNStack Developer" (a hashtag read by OCR) -> "MERN Stack Developer". */
export function tidyTitle(title: string): string {
  return (title || '').replace(/([A-Z]{2,})([A-Z][a-z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
}
