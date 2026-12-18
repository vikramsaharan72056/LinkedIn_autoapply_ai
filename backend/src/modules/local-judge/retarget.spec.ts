import { keywordHits, retarget, termsOf } from './retarget';
import { TailoredResume } from '../assessment/assessment.types';

const master = (): TailoredResume => ({
  name: 'A',
  headline: 'Engineer',
  contact: { email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
  summary: 'Summary.',
  skills: [
    { category: 'Frontend', items: ['Vue', 'React.js', 'Tailwind CSS'] },
    { category: 'Cloud', items: ['AWS (EC2, S3, Lambda)', 'Docker'] },
    { category: 'AI', items: ['LangChain', 'RAG', 'pgvector'] },
  ],
  experience: [
    { company: 'X', role: 'Dev', location: '', duration: '2025', bullets: ['Built a Vue admin panel.', 'Shipped a RAG assistant with LangChain and pgvector.'] },
    { company: 'Y', role: 'Dev', location: '', duration: '2023', bullets: ['Ran Docker on EC2.', 'Wrote React components.'] },
  ],
  projects: [
    { name: 'Shop', tech: ['Vue'], url: '', context: '', bullets: ['Store front.'] },
    { name: 'Bot', tech: ['LangChain', 'RAG'], url: '', context: '', bullets: ['RAG bot.'] },
  ],
  education: [],
  certifications: [],
});

describe('retarget', () => {
  it('splits skill items into terms', () => {
    expect(termsOf('AWS (EC2, S3, Lambda)')).toEqual(expect.arrayContaining(['aws', 'ec2', 's3', 'lambda']));
    expect(termsOf('React.js')).toEqual(expect.arrayContaining(['react.js', 'react']));
  });

  it('finds the skills a job names', () => {
    expect(keywordHits(master(), 'We need React and LangChain on AWS Lambda')).toEqual(['React.js', 'AWS (EC2, S3, Lambda)', 'LangChain']);
  });

  it('puts matching content first and keeps everything', () => {
    const r = retarget(master(), 'GenAI engineer: LangChain, RAG, pgvector');
    expect(r.skills[0].category).toBe('AI');
    expect(r.experience[0].bullets[0]).toMatch(/RAG assistant/);
    expect(r.experience.map((e) => e.company)).toEqual(['X', 'Y']);
    expect(r.projects[0].name).toBe('Bot');
    const count = (x: TailoredResume) => x.experience.reduce((n, e) => n + e.bullets.length, 0) + x.projects.length + x.skills.reduce((n, g) => n + g.items.length, 0);
    expect(count(r)).toBe(count(master()));
  });

  it('keeps the Stack line of a role last', () => {
    const m = master();
    m.experience[0].bullets.push('Stack: LangChain · RAG · pgvector · Vue');
    expect(retarget(m, 'LangChain RAG pgvector').experience[0].bullets.slice(-1)[0]).toMatch(/^Stack:/);
  });

  it('changes nothing when the job names none of the skills', () => {
    expect(retarget(master(), 'Accountant, Tally')).toEqual(master());
  });
});
