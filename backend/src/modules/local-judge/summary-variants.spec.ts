import { analyseJob, buildProfile } from './jd-analysis';
import { checkVariant, DEFAULT_VARIANTS, pickVariant } from './summary-variants';
import { TailoredResume } from '../assessment/assessment.types';

const master: TailoredResume = {
  name: 'A',
  headline: 'Engineer',
  contact: { email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
  summary: 'Full Stack Engineer with nearly 4 years shipping React, Node.js and Python apps on PostgreSQL and AWS, with RAG and LangChain, serving 1,000+ users.',
  skills: [{ category: 'All', items: ['React.js', 'Node.js', 'Python', 'FastAPI', 'PostgreSQL', 'AWS', 'LangChain', 'RAG'] }],
  experience: [{ company: 'X', role: 'Dev', location: '', duration: '2024', bullets: ['Built a medical billing assistant for patients.'] }],
  projects: [],
  education: [],
  certifications: [],
};
const raw = `${master.summary}\nCANDIDATE FACTS\nNo production experience with Java, Kubernetes.`;
const profile = buildProfile(master, raw);

describe('summary versions', () => {
  it('blocks tools and numbers the master does not have, and overlong text', () => {
    expect(checkVariant({ headline: 'React / Node.js', summary: 'Nearly 4 years with React and LangChain, 1,000+ users.' }, profile, raw)).toEqual([]);
    const bad = checkVariant({ headline: 'Java Engineer', summary: 'Kubernetes at scale for 5,000+ users.' }, profile, raw);
    expect(bad.join(' ')).toMatch(/Java/);
    expect(bad.join(' ')).toMatch(/Kubernetes/);
    expect(bad.join(' ')).toMatch(/5,000\+/);
    expect(checkVariant({ headline: 'x', summary: 'word '.repeat(60) }, profile, raw).join(' ')).toMatch(/two pages/);
  });

  it('uses only approved versions, by the job\'s tools, title and domain', () => {
    const all = DEFAULT_VARIANTS.map((v) => ({ ...v, approved: true }));
    const node = analyseJob(profile, 'Senior Node.js Developer', 'Requirements\nNode.js, React, PostgreSQL. Some LLM work.');
    expect(pickVariant(all, node)?.variant.id).toBe('js');
    const ai = analyseJob(profile, 'GenAI Engineer', 'Requirements\nLLM, RAG, LangChain, Python, FastAPI');
    expect(pickVariant(all, ai)?.variant.id).toBe('ai');
    const health = analyseJob(profile, 'Full Stack Engineer', 'Requirements\nPython, React, PostgreSQL\nWe build software for hospitals and patients.');
    expect(pickVariant(all, health)?.variant.id).toBe('health');
    expect(pickVariant(DEFAULT_VARIANTS, ai)).toBeNull();
  });
});
