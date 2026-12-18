jest.mock('../whatsapp/whatsapp-jobs.service', () => ({ WhatsAppJobsService: class {} }));
jest.mock('../local-judge/local-judge.service', () => ({ LocalJudgeService: class {} }));
jest.mock('../assessment/assessment.service', () => ({ AssessmentService: class {} }));
jest.mock('../assessment/master-resume.service', () => ({ MasterResumeService: class {} }));
jest.mock('../answers/answer.service', () => ({ AnswerService: class {} }));

import { ExternalApplyService } from './external-apply.service';
import { matchOption } from './form-fields';

const MASTER = `PROFESSIONAL EXPERIENCE
Full Stack Engineer. Python (FastAPI, Celery), Node.js, React, Next.js, TypeScript, PostgreSQL, AWS.
RAG pipeline with multi-model LLM orchestration (GPT-4, Claude, Gemini) serving 1,000+ users and 10,000+ documents, 60ms API response time.
Founding Engineer — Veltora Tech | Apr 2026 – Present | Ahmedabad
Senior Full Stack Engineer — Brainerhub Solutions LLP | Jan 2025 – Apr 2026 | Ahmedabad
- Built a pgvector RAG pipeline; cut API response time to 60ms through PostgreSQL query optimisation.
InterviewAI (Web + Desktop) | github.com/vikramsaharan72056 | 2024 – 2025
Full Stack Engineer (Contract) — PhoenixLabs | Jun 2026 – Present | Remote
- Backend engineer for PhoenixLabs' client Blume Health, a medical e-commerce platform: HubSpot integrations.
Docker, GitHub Actions, pgvector, JavaScript.`;

const svc: any = Object.create(ExternalApplyService.prototype);
svc.master = { getMasterResumeText: async () => ({ text: MASTER }) };
svc.masterAt = 0;
const job: any = { company: 'DuckDuckGo', jdText: 'Senior Web Compatibility Engineer. WebKit, Blink, browser extensions, Safari, privacy.' };

describe('grounding check (no invented experience)', () => {
  it('flags the invented Safari/polyfill story seen on 2026-10-31', async () => {
    const story =
      "Tracked down an issue where DuckDuckGo's website broke in Safari due to a CSS3 feature not supported in older versions. Fixed by adding a polyfill.";
    const bad = await svc.ungrounded(story, job, false);
    expect(bad).toEqual(expect.arrayContaining(['Safari', 'CSS3']));
    expect(bad).not.toContain('DuckDuckGo');
  });

  it('passes an answer built from the resume', async () => {
    const ok = 'Developed a RAG pipeline with multi-model LLM orchestration (GPT-4, Claude, Gemini) for a platform serving 1,000+ users, achieving 60ms API response time on PostgreSQL.';
    expect(await svc.ungrounded(ok, job, false)).toEqual([]);
  });

  it('lets motivation answers use the posting words, not experience answers', async () => {
    const motive = "I'm drawn to DuckDuckGo's privacy work and the WebKit and Blink compatibility challenges.";
    expect(await svc.ungrounded(motive, job, true)).toEqual([]);
    expect(await svc.ungrounded('Shipped code to browser extensions using WebKit and Blink engines.', job, false)).toEqual(expect.arrayContaining(['WebKit', 'Blink']));
  });
});

describe('experience answers must be about the owner, from the resume', () => {
  it('rejects claiming to have worked at the company applied to (seen 2026-10-31)', async () => {
    const p = await svc.groundingProblems('During my time at DuckDuckGo, I encountered an issue where a third-party script broke our site in multiple browsers.', job, false);
    expect(p.join(' ')).toMatch(/worked at DuckDuckGo/);
  });
  it('rejects a vague story with no project, employer or number from the resume', async () => {
    const p = await svc.groundingProblems('For a project involving a multi-tenant SaaS platform, I owned the end-to-end process from planning to deployment.', job, false);
    expect(p.join(' ')).toMatch(/no concrete project/);
  });
  it('rejects claiming more years than the owner has (Exa draft, 2026-10-31)', async () => {
    const p = await svc.groundingProblems('Excited to bring my 5+ years of experience in building production AI-powered systems to Exa.', { company: 'Exa', jdText: '' }, true);
    expect(p.join(' ')).toMatch(/claims 5\+ years/);
  });
  it('rejects crediting a metric to the wrong employer (RAG pipeline put at Veltora)', async () => {
    const p = await svc.groundingProblems('At Veltora Tech, I led the development of a RAG pipeline serving 1,000+ users.', { company: 'Exa', jdText: '' }, true);
    expect(p.join(' ')).toMatch(/credits 1,000\+ to Veltora Tech/);
  });
  it('recognises a client named inside an employer section (Blume Health under PhoenixLabs)', async () => {
    const p = await svc.groundingProblems('At Blume Health, I migrated automation into code, scaling to 1,000+ users with 60ms responses.', { company: 'DuckDuckGo', jdText: '' }, false);
    expect(p.join(' ')).toMatch(/credits .*1,000\+.* to PhoenixLabs/);
  });
  it('carries the employer into the next sentence ("This project ... 100+ users")', async () => {
    const p = await svc.groundingProblems('At Blume Health, I migrated automation into code. This project scaled to 1,000+ users.', { company: 'DuckDuckGo', jdText: '' }, false);
    expect(p.join(' ')).toMatch(/credits .*1,000\+.* to PhoenixLabs/);
  });
  it('accepts a story anchored in the resume', async () => {
    const p = await svc.groundingProblems('At Brainerhub I owned the RAG pipeline end to end and cut API response time to 60ms on PostgreSQL.', job, false);
    expect(p).toEqual([]);
  });
});

describe('matchOption', () => {
  it('maps a percentage into a range option (GPA bands)', () => {
    const bands = ['0-09', '10-19', '60-69', '70 - 79', '80 - 89', 'NA'];
    expect(bands[matchOption(bands, '65%')]).toBe('60-69');
    expect(bands[matchOption(bands, '72')]).toBe('70 - 79');
  });
  it('matches text options loosely', () => {
    expect(matchOption(['Yes', 'No'], 'no')).toBe(1);
    expect(matchOption(['A1', 'B2', 'C1', 'C2'], 'C1')).toBe(2);
  });
});
