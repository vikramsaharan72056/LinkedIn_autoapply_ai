import * as fs from 'fs';
import * as path from 'path';
import { parseMasterResume } from './master-resume-json';

const FIXTURE = `JANE DOE
Full Stack Engineer · RAG Pipelines · React / Node.js
+91 9000000000 · jane@example.com · Ahmedabad, India (Open to Remote)
linkedin.com/in/jane-doe · github.com/janedoe · janedoe.github.io/portfolio

PROFESSIONAL SUMMARY
Full Stack Engineer with nearly 4 years shipping production applications end-to-end.
Comfortable owning features from architecture to production.

TECHNICAL SKILLS
AI / LLM: RAG Pipelines, LangChain, pgvector
Frontend: React.js, Next.js, TypeScript
Backend: Python, FastAPI, Node.js, NestJS

PROFESSIONAL EXPERIENCE

Founding Engineer — Acme Labs | Apr 2026 – Present (full-time, own product) | Ahmedabad, India (Remote)
- Built and run the core product, a multi-model AI pipeline that publishes daily.
- Took the product from a local tool to a multi-tenant SaaS with Stripe billing.
- Stack: Python · FastAPI · React.js

Senior Full Stack Engineer — Beta Solutions LLP | Jan 2025 – Apr 2026 | Ahmedabad, India (On-site)
- Designed the AI orchestration layer for a medical bill negotiation platform.
- Cut API response time to 60ms through PostgreSQL query optimisation.

KEY PROJECTS

AI Medical Bill Negotiation Platform | Private client work | Jan 2025 – Apr 2026
Stack: NestJS · PostgreSQL · pgvector · LangChain
- Multi-model LLM orchestration and RAG pipeline powering an emotion-aware assistant.
- Scale: 1,000+ users, 10,000+ documents processed.

InterviewAI (Web + Desktop) | github.com/janedoe | 2024 – 2025
Stack: React · Electron · Node.js
- AI-powered interview preparation platform with LLM-driven feedback.

Portfolio | janedoe.github.io/portfolio | 2024
Stack: Next.js · React

EDUCATION
Bachelor of Arts, Psychology | Open University | 2016 – 2020
Full Stack Developer program | The Academy | Aug 2022 – Mar 2023 | Grade A+

CANDIDATE FACTS (source of truth for screening answers)
Notice period: 15-30 days.
`;

describe('parseMasterResume', () => {
  const r = parseMasterResume(FIXTURE);

  it('reads the header block', () => {
    expect(r.name).toBe('JANE DOE');
    expect(r.headline).toBe('Full Stack Engineer · RAG Pipelines · React / Node.js');
    expect(r.contact).toEqual({
      email: 'jane@example.com',
      phone: '+91 9000000000',
      location: 'Ahmedabad, India (Open to Remote)',
      linkedin: 'linkedin.com/in/jane-doe',
      github: 'github.com/janedoe',
      portfolio: 'janedoe.github.io/portfolio',
    });
  });

  it('joins the summary and splits skill groups', () => {
    expect(r.summary).toMatch(/^Full Stack Engineer with nearly 4 years .* architecture to production\.$/);
    expect(r.skills).toHaveLength(3);
    expect(r.skills[1]).toEqual({ category: 'Frontend', items: ['React.js', 'Next.js', 'TypeScript'] });
  });

  it('parses experience entries with role, company, duration, location and bullets (the stack line kept)', () => {
    expect(r.experience).toHaveLength(2);
    expect(r.experience[0]).toMatchObject({ role: 'Founding Engineer', company: 'Acme Labs', duration: 'Apr 2026 – Present (full-time, own product)', location: 'Ahmedabad, India (Remote)' });
    expect(r.experience[0].bullets).toHaveLength(3);
    expect(r.experience[1].bullets[1]).toMatch(/60ms/);
  });

  it('parses projects with stack, url and context, and never treats the stack line as a bullet', () => {
    expect(r.projects).toHaveLength(3);
    expect(r.projects[0]).toMatchObject({ name: 'AI Medical Bill Negotiation Platform', url: '', context: 'Private client work · Jan 2025 – Apr 2026', tech: ['NestJS', 'PostgreSQL', 'pgvector', 'LangChain'] });
    expect(r.projects[0].bullets).toHaveLength(2);
    expect(r.projects[1].url).toBe('github.com/janedoe');
    expect(r.projects[2]).toMatchObject({ url: 'janedoe.github.io/portfolio', bullets: [] });
  });

  it('parses education and folds the grade into the degree; candidate facts are ignored', () => {
    expect(r.education).toEqual([
      { degree: 'Bachelor of Arts, Psychology', institution: 'Open University', year: '2016 – 2020' },
      { degree: 'Full Stack Developer program (Grade A+)', institution: 'The Academy', year: 'Aug 2022 – Mar 2023' },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/Notice period/);
  });

  it('parses the real master resume when it is present', () => {
    const file = path.resolve(process.cwd(), '..', 'resumes', 'Master_Resume.txt');
    if (!fs.existsSync(file)) return;
    const m = parseMasterResume(fs.readFileSync(file, 'utf-8'));
    expect(m.name.length).toBeGreaterThan(2);
    expect(m.contact.email).toMatch(/@/);
    expect(m.experience.length).toBeGreaterThanOrEqual(3);
    expect(m.projects.length).toBeGreaterThanOrEqual(3);
    expect(m.education.length).toBeGreaterThanOrEqual(1);
    for (const e of m.experience) expect(e.bullets.length).toBeGreaterThan(0);
  });
});
