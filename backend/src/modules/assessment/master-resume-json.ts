import { TailoredResume } from './assessment.types';

/**
 * Deterministic parser: resumes/Master_Resume.txt -> the resume JSON the PDF builder renders.
 *
 * The master's layout (kept by the owner's rule that it is the single source of truth):
 *   line 1 name, line 2 headline, line 3 "phone · email · location", line 4 "linkedin · github · portfolio",
 *   then UPPERCASE section headings: PROFESSIONAL SUMMARY, TECHNICAL SKILLS ("Category: a, b, c"),
 *   PROFESSIONAL EXPERIENCE ("Role — Company | Duration | Location" + "- bullet" lines),
 *   KEY PROJECTS ("Name | Source | Period", "Stack: a · b", "- bullet"), EDUCATION ("Degree | Institution | Years [| Grade]").
 *   CANDIDATE FACTS (screening answers) is not part of the resume.
 */

const SEP = /\s[–—-]\s/; // " – ", " — ", " - "
const DOT = /\s*[·•]\s*/; // " · "
const isHeading = (l: string) => /^[A-Z][A-Z &/()-]{3,}$/.test(l.trim()) && !l.includes('|') && !l.includes(':');
const clean = (s: string) => (s || '').replace(/\s+/g, ' ').trim();
const bullet = (l: string) => clean(l.replace(/^[-•*]\s*/, ''));
const isBullet = (l: string) => /^[-•*]\s/.test(l.trim());

function sections(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let name = 'TOP';
  let buf: string[] = [];
  let seenText = false;
  for (const raw of (text || '').replace(/^﻿/, '').split(/\r?\n/)) {
    // The first line is the candidate's name (upper-case in the master), never a section heading.
    if (isHeading(raw) && seenText) {
      out.set(name, buf);
      name = raw.trim().toUpperCase();
      buf = [];
    } else {
      buf.push(raw);
      if (raw.trim()) seenText = true;
    }
  }
  out.set(name, buf);
  return out;
}

const find = (secs: Map<string, string[]>, re: RegExp): string[] => {
  for (const [k, v] of secs) if (re.test(k)) return v;
  return [];
};

export function parseMasterResume(text: string): TailoredResume {
  const secs = sections(text);
  const top = (secs.get('TOP') || []).map(clean).filter(Boolean);
  const [name = '', headline = '', contactLine = '', linksLine = ''] = top;

  const contactParts = contactLine.split(DOT).map(clean).filter(Boolean);
  const phone = contactParts.find((p) => /\+?\d[\d\s-]{7,}/.test(p) && !p.includes('@')) || '';
  const email = contactParts.find((p) => p.includes('@')) || '';
  const location = contactParts.find((p) => p !== phone && p !== email) || '';
  const links = linksLine.split(DOT).map(clean).filter(Boolean);
  const linkedin = links.find((l) => /linkedin\.com/i.test(l)) || '';
  const github = links.find((l) => /github\.com/i.test(l)) || '';
  const portfolio = links.find((l) => l !== linkedin && l !== github) || '';

  const summary = find(secs, /SUMMARY/).map(clean).filter(Boolean).join(' ');

  const skills = find(secs, /SKILL/)
    .map(clean)
    .filter((l) => /^[^:]{2,60}:\s*\S/.test(l))
    .map((l) => {
      const i = l.indexOf(':');
      return { category: clean(l.slice(0, i)), items: l.slice(i + 1).split(/,\s*(?![^()]*\))/).map(clean).filter(Boolean) };
    });

  const experience: TailoredResume['experience'] = [];
  for (const raw of find(secs, /EXPERIENCE/)) {
    const l = raw.trim();
    if (!l) continue;
    if (isBullet(l)) {
      if (experience.length) experience[experience.length - 1].bullets.push(bullet(l));
      continue;
    }
    if (l.includes('|')) {
      const [head, duration = '', loc = ''] = l.split('|').map(clean);
      const parts = head.split(SEP);
      experience.push({ role: clean(parts[0]), company: clean(parts.slice(1).join(' - ')) || clean(parts[0]), duration, location: loc, bullets: [] });
    }
  }

  const projects: TailoredResume['projects'] = [];
  for (const raw of find(secs, /PROJECT/)) {
    const l = raw.trim();
    if (!l) continue;
    if (/^Stack\s*:/i.test(l)) {
      if (projects.length) projects[projects.length - 1].tech = l.replace(/^Stack\s*:\s*/i, '').split(DOT).map(clean).filter(Boolean);
      continue;
    }
    if (isBullet(l)) {
      if (projects.length) projects[projects.length - 1].bullets.push(bullet(l));
      continue;
    }
    if ((l.match(/\|/g) || []).length >= 1) {
      const [pname, source = '', period = ''] = l.split('|').map(clean);
      const url = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(source) ? source : '';
      projects.push({ name: pname, tech: [], url, context: [source, period].filter(Boolean).join(' · '), bullets: [] });
    }
  }

  const education: TailoredResume['education'] = [];
  for (const raw of find(secs, /^EDUCATION/)) {
    const l = clean(raw);
    if (!l || !l.includes('|')) continue;
    const [degree = '', institution = '', year = '', grade = ''] = l.split('|').map(clean);
    education.push({ degree: grade ? `${degree} (${grade})` : degree, institution, year });
  }

  return {
    name,
    headline,
    contact: { email, phone, location, linkedin, github, portfolio },
    summary,
    skills,
    experience,
    projects,
    education,
    certifications: [],
  } as TailoredResume;
}
