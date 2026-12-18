import * as fs from 'fs';
import * as path from 'path';
import { PDFDocument } from 'pdf-lib';
import { ResumeBuilderService } from './resume-builder.service';
import { TailoredResume } from './assessment.types';

/**
 * Layout stress test: extreme titles, dates, locations, a token longer than a line, many bullets and
 * entries (multi-page). It must render without throwing; set STRESS_OUT=<file.pdf> to keep the PDF
 * for a visual check.
 */
jest.setTimeout(30000);

describe('ResumeBuilderService layout', () => {
  const svc = new ResumeBuilderService();

  const long = (n: number, word = 'Lorem') => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ');

  const resume: TailoredResume = {
    name: 'Vikram Singh',
    headline: 'Full Stack Engineer · RAG Pipelines & LLM Orchestration · AI-Powered Products · React / Node.js / Python / AWS · ' + long(8, 'Extra'),
    contact: { email: 'candidate@example.com', phone: '+91 9876500002', location: 'Ahmedabad, India (Open to Remote & Relocation)', linkedin: 'https://linkedin.com/in/vikram-singh-saharan', github: 'https://github.com/vikramsaharan72056', portfolio: 'https://vikramsaharan72056.github.io/portfolio-new' },
    summary: 'Full Stack Engineer with **nearly 4 years** shipping production SaaS; served 1,000+ users and 10,000+ documents with 60ms API response time. ' + long(60),
    skills: [
      { category: 'Backend', items: ['Python', 'FastAPI', 'Pydantic', 'SQLAlchemy', 'Alembic', 'Celery', 'Django', 'Flask', 'Node.js', 'NestJS', 'Express.js', 'REST APIs', 'GraphQL', 'WebSockets', 'Microservices', 'JWT', 'OAuth2', 'gRPC', 'Kafka', 'RabbitMQ'] },
      { category: 'A very long category name that should still render fine', items: ['One', 'Two'] },
    ],
    experience: [
      {
        role: 'Senior Principal Staff Full Stack Platform Engineer and Technical Lead for Distributed Systems',
        company: 'Extraordinarily Long Company Name Private Limited (formerly Known As Something Else Technologies)',
        location: 'Ahmedabad, Gujarat, India (Remote, occasional travel to Bengaluru and Pune offices)',
        duration: 'Apr 2026 - Present (full-time, own product, founding team member, equity)',
        bullets: [
          'Built **a multi-model AI pipeline (FastAPI, Celery, LangChain)** that autonomously generates video scripts; 5+ third-party AI services; 200+ Shopify merchant stores; 99.95% uptime.',
          'Unbreakable token: https://example.com/a/very/long/path/that/has/no/spaces/at/all/and/keeps/going/and/going/for/a/while/until/it/exceeds/the/line/width/for/sure/okay',
          ...Array.from({ length: 12 }, (_, i) => `Bullet ${i + 1}: ${long(18 + (i % 5) * 6, 'word')}`),
        ],
      },
      { role: 'Engineer', company: 'Short Co', location: '', duration: '2024', bullets: ['One short bullet.'] },
      { role: 'Full Stack Engineer (Contract)', company: 'PhoenixLabs', location: 'Coimbatore, India (Remote)', duration: 'Jun 2026 – Present (part-time contract, ends Oct 2026)', bullets: [long(30), long(25)] },
      { role: 'Developer', company: 'ASVINFOMEDIA', location: 'Chennai, India (Remote)', duration: 'Nov 2022 - Dec 2024', bullets: [long(20), long(20), long(20)] },
      { role: 'Intern', company: 'Tiny', location: 'Remote', duration: 'Jan 2022 - Oct 2022', bullets: [long(15)] },
      { role: 'Freelancer', company: '', location: '', duration: '', bullets: [long(12)] },
    ],
    projects: [
      { name: 'AI Medical Bill Negotiation Platform with an unusually long project name that wraps', tech: ['NestJS', 'PostgreSQL', 'pgvector', 'LangChain', 'React', 'Next.js', 'AWS', 'GPT-4', 'Docker', 'Kubernetes', 'Terraform'], url: 'https://github.com/vikramsaharan72056/some-repo', context: 'Brainerhub Solutions · Jan 2025 – Apr 2026', bullets: ['Multi-model LLM orchestration; 10,000+ bills analysed.', long(28)] },
      { name: 'InterviewAI', tech: ['React', 'Electron'], url: '', context: '2024 – 2025', bullets: [long(22)] },
      { name: 'No bullets project', tech: [], url: 'example.org', context: '', bullets: [] },
    ],
    education: [
      { institution: 'Indira Gandhi National Open University (IGNOU)', degree: 'Bachelor of Arts — Psychology', year: '2016 – 2020' },
      { institution: 'The 10x Academy', degree: 'Full Stack Developer program (Grade A+)', year: 'Aug 2022 – Mar 2023' },
      { institution: 'Institution only, no degree', degree: '', year: '2015' },
    ],
    certifications: ['AWS Certified Solutions Architect – Associate', long(25)],
  };

  // Full PDF render with font embedding: a few seconds on a loaded machine or a CI runner.
  it('renders extreme content without throwing, across pages', async () => {
    const bytes = await svc.render(resume);
    expect(bytes.length).toBeGreaterThan(1000);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
    if (process.env.STRESS_OUT) {
      fs.mkdirSync(path.dirname(process.env.STRESS_OUT), { recursive: true });
      fs.writeFileSync(process.env.STRESS_OUT, bytes);
    }
  });

  it('renders an empty-ish resume', async () => {
    const bytes = await svc.render({ name: 'X', headline: '', contact: { email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' }, summary: '', skills: [], experience: [], projects: [], education: [], certifications: [] });
    expect(bytes.length).toBeGreaterThan(500);
  });
});
