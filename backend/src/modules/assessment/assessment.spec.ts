import { validateAssessment } from './assessment.types';
import { ResumeBuilderService, toWinAnsi } from './resume-builder.service';

const sample = {
  score: 82,
  verdict: 'apply',
  summary: 'Strong match.',
  reasons: ['React + NestJS'],
  matchedSkills: ['React', 'NestJS'],
  gaps: ['Kafka'],
  resumeVariant: 'MERN',
  resume: {
    name: 'Vikram Singh',
    headline: 'Full Stack Developer – React • NestJS • AWS',
    contact: { email: 'v@example.com', phone: '+91 9999999999', location: 'Ahmedabad, India', linkedin: 'https://linkedin.com/in/x', github: 'https://github.com/x', portfolio: '' },
    summary: 'Full-stack developer with 3 years’ experience building scalable apps.',
    skills: [{ category: 'Frontend', items: ['React', 'Next.js', 'TypeScript'] }, { category: 'Backend', items: ['NestJS', 'Node.js'] }],
    experience: [
      { company: 'Phiny', role: 'Full Stack Developer', location: 'Ahmedabad', duration: '2023 – Present', bullets: ['Cut query times by 40% with Redis caching.', 'Shipped MERN apps on AWS EC2/RDS.'] },
    ],
    projects: [{ name: 'AutoApply AI', tech: ['NestJS', 'Playwright'], url: 'https://github.com/x/autoapply', bullets: ['Automated LinkedIn Easy Apply with Claude.'] }],
    education: [{ institution: 'Some University', degree: 'B.Tech CSE', year: '2022' }],
    certifications: [],
  },
  coverLetter: 'Dear team...',
  screeningAnswers: [{ question: 'Years of experience with React?', answer: '3', confidence: 0.9 }],
};

describe('validateAssessment', () => {
  it('accepts a valid payload and applies defaults', () => {
    const a = validateAssessment(sample);
    expect(a.score).toBe(82);
    expect(a.redFlags).toEqual([]);
    expect(a.recruiterMessage).toBe('');
  });
  it('rejects a payload without a resume', () => {
    expect(() => validateAssessment({ score: 50, verdict: 'maybe' })).toThrow(/resume/);
  });
  it('rejects out-of-range scores and unknown verdicts', () => {
    expect(() => validateAssessment({ ...sample, score: 120 })).toThrow(/score/);
    expect(() => validateAssessment({ ...sample, verdict: 'yes' })).toThrow(/verdict/);
  });
});

describe('ResumeBuilderService', () => {
  it('normalises unicode punctuation for Helvetica', () => {
    expect(toWinAnsi('React • NestJS – 3 years’ ₹10L')).toBe("React - NestJS - 3 years' Rs.10L");
  });

  it('renders a PDF with the resume content', async () => {
    const svc = new ResumeBuilderService();
    const bytes = await svc.render(validateAssessment(sample).resume);
    expect(bytes.length).toBeGreaterThan(2000);
    const head = Buffer.from(bytes.slice(0, 8)).toString('latin1');
    expect(head.startsWith('%PDF-')).toBe(true);
  });
});
