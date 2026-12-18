/**
 * The master resume measured, and the depth a tailored resume must keep. The tailored resume is the master
 * re-targeted for one job, not a précis: same number of roles, nearly the same number of bullets, full sentences
 * with the master's specifics, most of the skills, most of the projects, all the education. The targets are
 * derived from the master text each time, so a longer master raises them.
 */

export interface MasterRole {
  company: string;
  title: string;
  bullets: number;
  words: number;
}
export interface MasterProject {
  name: string;
  bullets: number;
  words: number;
}
export interface MasterMetrics {
  words: number;
  summaryWords: number;
  skillGroups: number;
  skillItems: number;
  roles: MasterRole[];
  experienceBullets: number;
  experienceWords: number;
  avgBulletWords: number;
  projects: MasterProject[];
  educationEntries: number;
}

export interface ResumeTargets {
  summaryMinWords: number;
  summaryMaxWords: number;
  /** Company -> minimum bullets for that role. */
  roleMinBullets: Record<string, number>;
  bulletMinWords: number;
  bulletAvgMinWords: number;
  experienceMinWords: number;
  skillGroupsMin: number;
  skillItemsMin: number;
  projectsMin: number;
  projectBulletsMin: number;
  projectBulletMinWords: number;
  educationMin: number;
  totalMinWords: number;
  pages: string;
}

const words = (s: string) => (s || '').trim().split(/\s+/).filter(Boolean).length;
const isHeading = (l: string) => /^[A-Z][A-Z &/()-]{3,}$/.test(l.trim()) && !l.includes('|') && !l.includes(':');
const norm = (s: string) => (s || '').toLowerCase().replace(/\b(pvt\.?|private|ltd\.?|limited|llp|inc\.?|llc|solutions?)\b/g, '').replace(/[^a-z0-9]/g, '');

export function measureMaster(text: string): MasterMetrics {
  const lines = (text || '').split(/\r?\n/);
  const sections: { name: string; lines: string[] }[] = [];
  let cur = { name: 'TOP', lines: [] as string[] };
  for (const l of lines) {
    if (isHeading(l)) {
      sections.push(cur);
      cur = { name: l.trim().toUpperCase(), lines: [] };
    } else cur.lines.push(l);
  }
  sections.push(cur);
  const sec = (re: RegExp) => sections.find((s) => re.test(s.name))?.lines || [];

  const summaryWords = sec(/SUMMARY/).reduce((n, l) => n + words(l), 0);

  const skillLines = sec(/SKILL/).filter((l) => /^[^:]{2,60}:\s*\S/.test(l.trim()));
  const skillItems = skillLines.reduce((n, l) => n + l.split(':').slice(1).join(':').split(/,\s*/).filter((x) => x.trim()).length, 0);

  const roles: MasterRole[] = [];
  for (const raw of sec(/EXPERIENCE/)) {
    const l = raw.trim();
    if (!l) continue;
    if (/^[-•*]\s*Stack\s*:/i.test(l) || /^Stack\s*:/i.test(l)) continue; // the stack line is not a bullet
    if (/^[-•*]\s/.test(l)) {
      if (roles.length) {
        roles[roles.length - 1].bullets++;
        roles[roles.length - 1].words += words(l.replace(/^[-•*]\s*/, ''));
      }
      continue;
    }
    if (l.includes('|')) {
      const head = l.split('|')[0];
      const parts = head.split(/\s[–—-]\s/);
      roles.push({ title: (parts[0] || '').trim(), company: (parts[1] || parts[0] || '').trim(), bullets: 0, words: 0 });
    }
  }
  const experienceBullets = roles.reduce((n, r) => n + r.bullets, 0);
  const experienceWords = roles.reduce((n, r) => n + r.words, 0);

  const projects: MasterProject[] = [];
  for (const raw of sec(/PROJECT/)) {
    const l = raw.trim();
    if (!l) continue;
    if (/^Stack\s*:/i.test(l)) continue;
    if (/^[-•*]\s/.test(l)) {
      if (projects.length) {
        projects[projects.length - 1].bullets++;
        projects[projects.length - 1].words += words(l.replace(/^[-•*]\s*/, ''));
      }
      continue;
    }
    if ((l.match(/\|/g) || []).length >= 2) projects.push({ name: l.split('|')[0].trim(), bullets: 0, words: 0 });
  }

  const educationEntries = sec(/^EDUCATION/).filter((l) => l.trim() && l.includes('|')).length;

  return {
    words: words(text),
    summaryWords,
    skillGroups: skillLines.length,
    skillItems,
    roles,
    experienceBullets,
    experienceWords,
    avgBulletWords: experienceBullets ? Math.round(experienceWords / experienceBullets) : 0,
    projects,
    educationEntries,
  };
}

export function targetsFrom(m: MasterMetrics): ResumeTargets {
  const roleMinBullets: Record<string, number> = {};
  for (const r of m.roles) roleMinBullets[r.company] = Math.max(3, Math.min(6, r.bullets - 1));
  const expMinBullets = Object.values(roleMinBullets).reduce((a, b) => a + b, 0);
  const summaryMinWords = Math.max(80, Math.round(m.summaryWords * 0.75));
  const experienceMinWords = Math.max(300, Math.round(m.experienceWords * 0.6), expMinBullets * 18);
  const projectsMin = Math.min(4, Math.max(3, m.projects.length));
  const skillItemsMin = Math.max(30, Math.round(m.skillItems * 0.6));
  return {
    summaryMinWords,
    summaryMaxWords: Math.max(140, Math.round(m.summaryWords * 1.25)),
    roleMinBullets,
    bulletMinWords: 12,
    bulletAvgMinWords: 18,
    experienceMinWords,
    skillGroupsMin: Math.max(5, m.skillGroups - 2),
    skillItemsMin,
    projectsMin,
    projectBulletsMin: 2,
    projectBulletMinWords: 12,
    educationMin: Math.max(1, m.educationEntries),
    totalMinWords: summaryMinWords + experienceMinWords + projectsMin * 45 + skillItemsMin,
    pages: 'two A4 pages, like the master PDF',
  };
}

/** The targets as a paragraph for Claude, with the master's own numbers next to them. */
export function describeTargets(m: MasterMetrics, t: ResumeTargets): string {
  const roles = m.roles.map((r) => `${r.company}: ${r.bullets} bullets in the master, keep at least ${t.roleMinBullets[r.company]}`).join('; ');
  return [
    `RESUME DEPTH TARGETS (measured from this master resume; the app rejects a submission below them):`,
    `- Summary: ${t.summaryMinWords}-${t.summaryMaxWords} words (the master's summary is ${m.summaryWords} words).`,
    `- Experience: every one of the ${m.roles.length} roles, in the master's order. Bullets per role: ${roles}. Every bullet is a full sentence of ${t.bulletMinWords}-35 words (average ${t.bulletAvgMinWords}+) that keeps the master's specifics: stack names, numbers, scale, what you owned. Reword and reorder for the JD; never shorten a bullet into a fragment. At least ${t.experienceMinWords} words of experience bullets in total (master: ${m.experienceWords}).`,
    `- Skills: at least ${t.skillGroupsMin} of the master's ${m.skillGroups} groups and ${t.skillItemsMin} of its ${m.skillItems} items (JD-relevant items first; drop only what is clearly irrelevant).`,
    `- Projects: at least ${t.projectsMin} of the master's ${m.projects.length} KEY PROJECTS (every one whose stack or domain overlaps the JD), each with its context line (source · period), its stack (3+ items) and ${t.projectBulletsMin}-3 full bullets of ${t.projectBulletMinWords}+ words.`,
    `- Education: all ${m.educationEntries} entries.`,
    `- Length: about ${t.totalMinWords}+ words in total, ${t.pages}. Titles, dates and the story must agree with the LinkedIn profile text provided.`,
  ].join('\n');
}

/** Problems with a tailored resume against the targets; empty when it passes. */
export function checkResumeAgainstTargets(resume: any, m: MasterMetrics, t: ResumeTargets): string[] {
  const problems: string[] = [];
  const sw = words(resume?.summary || '');
  if (sw < t.summaryMinWords) problems.push(`summary is ${sw} words, need ${t.summaryMinWords}-${t.summaryMaxWords} (the master's is ${m.summaryWords})`);

  const groups = (resume?.skills || []).filter((g: any) => g?.items?.length);
  const items = groups.reduce((n: number, g: any) => n + g.items.length, 0);
  if (groups.length < t.skillGroupsMin || items < t.skillItemsMin) problems.push(`skills have ${groups.length} group(s) with ${items} item(s), need ${t.skillGroupsMin}+ groups and ${t.skillItemsMin}+ items (master: ${m.skillGroups} groups, ${m.skillItems} items)`);

  const exp: any[] = resume?.experience || [];
  const seen = new Set<string>();
  let expWords = 0;
  let expBullets = 0;
  let shortBullets = 0;
  for (const e of exp) {
    const bullets: string[] = (e?.bullets || []).map((b: string) => String(b || '').replace(/\*\*/g, '').trim()).filter(Boolean);
    for (const b of bullets) {
      const w = words(b);
      expWords += w;
      expBullets++;
      if (w < t.bulletMinWords) shortBullets++;
    }
    const master = m.roles.find((r) => norm(r.company) && (norm(e?.company).includes(norm(r.company)) || norm(r.company).includes(norm(e?.company))));
    if (master) {
      seen.add(master.company);
      const min = t.roleMinBullets[master.company];
      if (bullets.length < min) problems.push(`${master.company}: ${bullets.length} bullet(s), keep at least ${min} of the master's ${master.bullets}`);
    } else if (bullets.length < 3) problems.push(`${e?.company || e?.role || 'a role'}: ${bullets.length} bullet(s), need 3+`);
  }
  for (const r of m.roles) if (!seen.has(r.company)) problems.push(`role at ${r.company} is missing; keep every role from the master resume`);
  if (expWords < t.experienceMinWords) problems.push(`experience bullets total ${expWords} words, need ${t.experienceMinWords}+ (master: ${m.experienceWords}); write full sentences with the master's specifics`);
  if (expBullets && expWords / expBullets < t.bulletAvgMinWords) problems.push(`experience bullets average ${Math.round(expWords / expBullets)} words, need ${t.bulletAvgMinWords}+ (master: ${m.avgBulletWords}); these are fragments, not the master's sentences`);
  if (shortBullets) problems.push(`${shortBullets} experience bullet(s) under ${t.bulletMinWords} words`);

  const projects: any[] = resume?.projects || [];
  if (projects.length < t.projectsMin) problems.push(`${projects.length} project(s), include at least ${t.projectsMin} of the master's ${m.projects.length} KEY PROJECTS`);
  projects.forEach((p, i) => {
    const bullets: string[] = (p?.bullets || []).map((b: string) => String(b || '').replace(/\*\*/g, '').trim()).filter(Boolean);
    const full = bullets.filter((b) => words(b) >= t.projectBulletMinWords);
    if (full.length < t.projectBulletsMin) problems.push(`project "${p?.name || i + 1}": ${full.length} full bullet(s) of ${t.projectBulletMinWords}+ words, need ${t.projectBulletsMin}+`);
    if (!(p?.context || '').trim()) problems.push(`project "${p?.name || i + 1}": context missing (source · period, as in the master)`);
    if ((p?.tech || []).length < 3) problems.push(`project "${p?.name || i + 1}": stack has ${(p?.tech || []).length} item(s), list the master's stack (3+)`);
  });

  if ((resume?.education || []).length < t.educationMin) problems.push(`education has ${(resume?.education || []).length} entr${(resume?.education || []).length === 1 ? 'y' : 'ies'}, the master has ${m.educationEntries}`);

  const total = sw + expWords + projects.reduce((n: number, p: any) => n + (p?.bullets || []).reduce((k: number, b: string) => k + words(String(b || '')), 0) + words(p?.context || ''), 0) + items;
  if (total < t.totalMinWords) problems.push(`about ${total} words in total, need ${t.totalMinWords}+ (${t.pages})`);
  return problems;
}
