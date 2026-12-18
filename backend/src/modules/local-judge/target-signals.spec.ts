import { statedMaxLpa, targetSignals } from './target-signals';

const sum = (title: string, jd: string) => targetSignals(title, jd).parts.reduce((n, [, v]) => n + v, 0);

describe('target signals (career target 2026-11-25)', () => {
  it('rewards an AI-first startup role', () => {
    const s = targetSignals('Full Stack AI Engineer', 'Seed-funded startup building LLM agents with RAG, LangChain and pgvector. ESOPs.');
    expect(s.target).toBe(true);
    expect(sum('Full Stack AI Engineer', 'Seed-funded startup building LLM agents with RAG, LangChain and pgvector. ESOPs.')).toBeGreaterThanOrEqual(13);
  });
  it('gives a founding engineer role its own bonus', () => {
    expect(targetSignals('Founding Engineer', 'Early-stage YC W25 company, LLM, RAG, embeddings').parts.map(([k]) => k)).toEqual(
      expect.arrayContaining(['founding engineer role', 'startup / founding team']),
    );
  });
  it('marks down service / support work and a low pay ceiling', () => {
    expect(sum('Full Stack Developer', 'Hiring for one of our client at client location. L1/L2 support.')).toBeLessThan(0);
    expect(sum('Full Stack Developer', 'CTC: 6-10 LPA')).toBe(-15);
  });
  it('is neutral on a plain product posting', () => {
    expect(sum('Full Stack Developer', 'Build features in React and Node.js for our SaaS product.')).toBe(0);
  });
  it('reads stated pay', () => {
    expect(statedMaxLpa('Salary: 12-18 LPA')).toBe(18);
    expect(statedMaxLpa('up to 25 lakhs per annum')).toBe(25);
    expect(statedMaxLpa('INR 1800000 per annum')).toBe(18);
    expect(statedMaxLpa('3+ years of experience, React, Node')).toBeNull();
  });
});
