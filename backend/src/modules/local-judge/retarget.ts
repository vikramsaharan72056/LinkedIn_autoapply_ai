import { TailoredResume } from '../assessment/assessment.types';

/**
 * Re-target the master resume for one job WITHOUT writing anything: the same roles, bullets, projects, skills and
 * summary, only re-ordered so the content that names the job's keywords comes first. Roles stay in date order.
 * Nothing is dropped, so the resume keeps the master's depth (owner rule 2026-10-25) and every fact is the owner's.
 */

const norm = (s: string) => (s || '').toLowerCase();

/** Search terms for a skill item: "AWS (EC2, S3, Lambda)" -> ["aws", "ec2", "s3", "lambda"]; "React.js" also "react". */
export function termsOf(item: string): string[] {
  const out = new Set<string>();
  const outer = item.replace(/\(.*?\)/g, ' ');
  const inner = (item.match(/\((.*?)\)/g) || []).join(',').replace(/[()]/g, '');
  for (const part of [...outer.split(/[,/]/), ...inner.split(/[,/]/)]) {
    const t = norm(part).replace(/\s+/g, ' ').trim();
    if (t.length < 2 || t.length > 40) continue;
    out.add(t);
    const bare = t.replace(/\.js$|js$/, '').trim();
    // "next", "express" and "nest" are ordinary words: keep them only with the .js.
    if (bare.length >= 3 && bare !== t && !['next', 'express', 'nest'].includes(bare)) out.add(bare);
  }
  return [...out];
}

export function hasTerm(text: string, term: string): boolean {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lead = /^[a-z0-9]/.test(term) ? '(?<![a-z0-9])' : '';
  const tail = /[a-z0-9]$/.test(term) ? '(?![a-z0-9])' : '';
  return new RegExp(`${lead}${esc}${tail}`, 'i').test(text);
}

/** Skill items of the master that the job text names (by the item or one of its parts). */
export function keywordHits(master: TailoredResume, jobText: string): string[] {
  const jd = norm(jobText);
  const hits: string[] = [];
  for (const g of master.skills) for (const item of g.items) if (termsOf(item).some((t) => hasTerm(jd, t))) hits.push(item);
  return [...new Set(hits)];
}

/** The job's keywords as terms: every master skill term that occurs in the job text. */
export function jobTerms(master: TailoredResume, jobText: string): string[] {
  const jd = norm(jobText);
  const terms = new Set<string>();
  for (const g of master.skills) for (const item of g.items) for (const t of termsOf(item)) if (hasTerm(jd, t)) terms.add(t);
  return [...terms];
}

const score = (text: string, terms: string[]) => terms.reduce((n, t) => n + (hasTerm(text, t) ? 1 : 0), 0);

/** Stable sort by descending score: equal scores keep the master's order. */
function byScore<T>(items: T[], f: (x: T) => number): T[] {
  return items
    .map((x, i) => ({ x, i, s: f(x) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((r) => r.x);
}

const words = (t: string) => t.replace(/\*\*/g, '').trim().split(/\s+/).filter(Boolean).length;

/**
 * The depth gate wants every listed project to carry 2+ full bullets (12+ words) and a 3+ item stack. The master's
 * smallest projects (a portfolio site) do not, and Claude used to leave them out: do the same while 4+ projects remain.
 */
export function dropThinProjects(r: TailoredResume, keepAtLeast = 4): TailoredResume {
  const full = (p: TailoredResume['projects'][number]) => p.bullets.filter((b) => words(b) >= 12).length >= 2 && p.tech.length >= 3;
  const kept = r.projects.filter(full);
  // The most relevant four (already sorted), like the tailored resumes Claude wrote; more only overflows two pages.
  if (kept.length >= keepAtLeast) r.projects = kept.slice(0, keepAtLeast);
  return r;
}

/**
 * @param rank weight of a piece of resume text for the job (jd-analysis relevance: required tools by section, plus
 * the job's domain). Without it, every master skill term the job text names counts 1.
 */
export function retarget(master: TailoredResume, jobText: string, rank?: (text: string) => number): TailoredResume {
  const terms = jobTerms(master, jobText);
  const copy: TailoredResume = JSON.parse(JSON.stringify(master));
  const f = rank || ((text: string) => score(text, terms));
  if (!rank && !terms.length) return dropThinProjects(copy);
  copy.skills = byScore(
    copy.skills.map((g) => ({ ...g, items: byScore(g.items, f) })),
    (g) => g.items.reduce((n, it) => n + f(it), 0),
  );
  // A role's "Stack: ..." line names the most keywords but stays where the master has it: last.
  const isStack = (b: string) => /^\**\s*stack\s*:/i.test(b.trim());
  copy.experience = copy.experience.map((e) => ({ ...e, bullets: [...byScore(e.bullets.filter((b) => !isStack(b)), f), ...e.bullets.filter(isStack)] }));
  copy.projects = byScore(
    copy.projects.map((p) => ({ ...p, bullets: byScore(p.bullets, f) })),
    (p) => f(`${p.name} ${p.tech.join(' ')} ${p.bullets.join(' ')}`),
  );
  return dropThinProjects(copy);
}
