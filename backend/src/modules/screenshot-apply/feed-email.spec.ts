import { firstNameFromEmail, openingSentence, sharedSkills, tidyTitle } from './feed-email';

const master = `VIKRAM SINGH
Full Stack Engineer · RAG Pipelines
Full Stack Engineer with 4 years (Nov 2022 – present) designing and shipping production applications end-to-end, from Python (FastAPI, Celery) and Node.js backends to React and Next.js frontends in TypeScript, on PostgreSQL and AWS. Founding Engineer of Veltora Tech.
Backend: Python, FastAPI, Node.js, NestJS, Express.js, REST APIs, GraphQL
Database: PostgreSQL, MongoDB`;

describe('feed post application email (built from the master only)', () => {
  it('takes a first name from a personal address, not from hr@', () => {
    expect(firstNameFromEmail('Priya.sharma@example-tech.com')).toBe('Priya');
    expect(firstNameFromEmail('neha.verma@example.org')).toBe('Neha');
    expect(firstNameFromEmail('hr@company.com')).toBeNull();
    expect(firstNameFromEmail('careers@company.com')).toBeNull();
  });
  it('claims only skills the master lists', () => {
    expect(sharedSkills('Skills: Nextjs NestJS Reactjs Nodejs TypeScript Kotlin', master)).toEqual(['React.js', 'Next.js', 'Node.js', 'NestJS', 'TypeScript']);
    expect(sharedSkills('Skills: Kotlin Swift', master)).toEqual([]);
  });
  it('reads the opening sentence of the master', () => {
    const first = openingSentence(master);
    expect(first).toMatch(/^Full Stack Engineer with 4 years \(Nov 2022 – present\) designing/);
    expect(first).toMatch(/on PostgreSQL and AWS\.$/);
    expect(first).not.toMatch(/Founding/);
  });
  it('tidies a hashtag title', () => {
    expect(tidyTitle('MERNStack Developer')).toBe('MERN Stack Developer');
    expect(tidyTitle('React.js Developer')).toBe('React.js Developer');
    expect(tidyTitle('AI Engineer')).toBe('AI Engineer');
  });
});
