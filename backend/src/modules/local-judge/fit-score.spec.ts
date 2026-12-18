import { fitScore } from './fit-score';
import { analyseJob, buildProfile, relevance, sectionLines } from './jd-analysis';
import { retarget } from './retarget';
import { TailoredResume } from '../assessment/assessment.types';

const master: TailoredResume = {
  name: 'A',
  headline: '',
  contact: { email: '', phone: '', location: '', linkedin: '', github: '', portfolio: '' },
  summary: '',
  skills: [{ category: 'All', items: ['React.js', 'Next.js', 'Node.js', 'Express.js', 'TypeScript', 'Python', 'FastAPI', 'PostgreSQL', 'AWS (EC2, S3)', 'Docker', 'LangChain', 'RAG', 'Alembic'] }],
  experience: [
    { company: 'Shop', role: 'Dev', location: '', duration: '2024', bullets: ['Built search for Shopify merchant stores in Node.js.', 'Built a medical billing assistant for patients with RAG and LangChain.'] },
  ],
  projects: [],
  education: [],
  certifications: [],
};
const raw = 'CANDIDATE FACTS\nHas deployed AI agents in production. No production experience with Java, Kubernetes, Azure.\n';
const profile = buildProfile(master, raw);

describe('jd-analysis', () => {
  it('reads the facts: AI agents are had, the listed tools are hard gaps', () => {
    expect(profile.have.has('AI agents')).toBe(true);
    expect([...profile.hardGaps]).toEqual(expect.arrayContaining(['Java', 'Kubernetes', 'Azure']));
    expect(profile.have.has('Azure')).toBe(false);
  });

  it('splits a posting into required, preferred, company blurb and perks', () => {
    const lines = sectionLines('About Acme\nAcme sells shoes.\n💻 Requirements:\nReact and Node.js\nNice to have\nKafka\nBenefits\nHealth insurance');
    expect(lines.map((l) => l.where)).toEqual(['about', 'core', 'preferred', 'perks']);
  });

  it('matches through aliases and does not read "next" or "express" as tools', () => {
    const cov = analyseJob(profile, 'Engineer', 'You will work with Postgres and SQL migrations. Next, express your ideas.');
    expect(cov.matched.map((m) => m.term)).toEqual(expect.arrayContaining(['PostgreSQL', 'Database migrations']));
    expect(cov.matched.map((m) => m.term)).not.toContain('Next.js');
    expect(cov.matched.map((m) => m.term)).not.toContain('Express.js');
  });

  it('treats "Azure or AWS" as an alternative, a stack built on Azure as a hard gap', () => {
    const alt = analyseJob(profile, 'Engineer', 'Requirements\nReact, Node.js, Azure or AWS');
    expect(alt.missing.find((m) => m.term === 'Azure')?.alt).toBe('AWS');
    const hard = analyseJob(profile, 'Engineer', 'Requirements\nReact, Node.js\nDeploy to Azure.\nAzure Functions.\nAzure SQL.');
    const az = hard.missing.find((m) => m.term === 'Azure')!;
    expect(az.hard).toBe(true);
    expect(az.alt).toBeUndefined();
    expect(fitScore(hard, 'Engineer', null).central).toEqual(['Azure']);
  });

  it('does not treat unrelated neighbours as alternatives', () => {
    const cov = analyseJob(profile, 'Engineer', 'Requirements\nKubernetes/Docker deployments');
    expect(cov.missing.find((m) => m.term === 'Kubernetes')?.alt).toBeUndefined();
  });

  it('finds the domain outside the perks', () => {
    expect(analyseJob(profile, 'Engineer', 'We build software for hospitals and patients.\nReact').domainMatch).toContain('healthcare');
    expect(analyseJob(profile, 'Engineer', 'React\nBenefits\nMedical insurance for you').domainMatch).toEqual([]);
  });
});

describe('fitScore', () => {
  it('rates a well covered job above the apply line and a thin or off-stack one below', () => {
    const good = analyseJob(profile, 'Full Stack Engineer (React, Node.js)', 'Requirements\nReact, Node.js, TypeScript, PostgreSQL, AWS, Docker, Python, FastAPI, LangChain, RAG');
    expect(fitScore(good, 'Full Stack Engineer (React, Node.js)', null).score).toBeGreaterThanOrEqual(75);
    const thin = analyseJob(profile, 'Software Engineer', 'We use React and lots of other things.');
    expect(fitScore(thin, 'Software Engineer', null).score).toBeLessThan(70);
    const java = analyseJob(profile, 'Engineer', 'Requirements\nJava, Kubernetes, React, Node.js, PostgreSQL, AWS');
    expect(fitScore(java, 'Engineer', null).missingHard).toEqual(expect.arrayContaining(['Java', 'Kubernetes']));
  });

  it('marks senior titles', () => {
    const cov = analyseJob(profile, 'Lead Engineer', 'React');
    expect(fitScore(cov, 'Lead Engineer', null).tooSenior).toBe(true);
  });
});

describe('retarget with the coverage report', () => {
  it('puts the bullet in the job\'s domain first', () => {
    const cov = analyseJob(profile, 'Engineer', 'Requirements\nNode.js\nWe serve hospitals and patients.');
    const r = retarget(master, 'Node.js hospitals', (t) => relevance(t, cov, profile));
    expect(r.experience[0].bullets[0]).toMatch(/medical/);
  });
});
