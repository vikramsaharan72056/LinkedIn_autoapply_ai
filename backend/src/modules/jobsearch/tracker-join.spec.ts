import { fitFromResult, isLatexBuildArtifact, matchTracker, normUrl } from './tracker-join';

const tracker = [
  { company: 'Script Assist', role: 'Full Stack Engineer', source: 'https://www.linkedin.com/jobs/view/4479410630' },
  { company: 'Enterprise Bot', role: 'Senior Node.js Backend Engineer', source: 'https://www.linkedin.com/jobs/view/4479425247' },
  { company: 'Pocketpills', role: 'AI Engineer - LLM & Agentic AI', source: 'LinkedIn' },
  { company: 'Certa', role: 'AI', source: '' },
];

describe('matchTracker', () => {
  it('joins by the posting URL first, ignoring query, fragment, case and a trailing slash', () => {
    const row = matchTracker({ url: 'https://www.linkedin.com/jobs/view/4479410630/?refId=abc#top', company: 'Other', title: 'Other' }, tracker);
    expect(row?.company).toBe('Script Assist');
  });

  it('joins by company and exact role when the tracker has no URL', () => {
    const row = matchTracker({ url: 'https://in.linkedin.com/jobs/view/x-4483176448', company: 'Pocketpills', title: 'AI Engineer - LLM & Agentic AI' }, tracker);
    expect(row?.company).toBe('Pocketpills');
  });

  it('joins a long portal title to the shortened tracker role for the same company', () => {
    const row = matchTracker({ url: 'https://example.com/other', company: 'Script Assist', title: 'Full Stack Engineer - Node.js, NestJS, React, TypeScript | SaaS' }, tracker);
    expect(row?.role).toBe('Full Stack Engineer');
  });

  it('does not join on a short role prefix or across companies', () => {
    expect(matchTracker({ url: 'https://example.com/a', company: 'Certa', title: 'AI Engineer' }, tracker)).toBeNull();
    expect(matchTracker({ url: 'https://example.com/b', company: 'Bloom AI', title: 'Full Stack Engineer' }, tracker)).toBeNull();
  });

  it('returns null for a job without company or title', () => {
    expect(matchTracker({ url: '', company: '', title: '' }, tracker)).toBeNull();
  });
});

describe('fitFromResult', () => {
  it('reads the three phrasings /apply uses', () => {
    expect(fitFromResult('The role scores 80/100, a strong fit.')).toBe('80');
    expect(fitFromResult('## Fit evaluation: 82/100, strong fit')).toBe('82');
    expect(fitFromResult('**Overall:** 78 / 100')).toBe('78');
  });

  it('is undefined when no score is stated', () => {
    expect(fitFromResult('Drafted the documents.')).toBeUndefined();
    expect(fitFromResult(undefined)).toBeUndefined();
  });
});

describe('isLatexBuildArtifact', () => {
  it('matches build leftovers of tailored documents only', () => {
    expect(isLatexBuildArtifact('main_script_assist_full_stack_engineer.aux')).toBe(true);
    expect(isLatexBuildArtifact('cover_enterprise_bot_senior_nodejs_backend_engineer.log')).toBe(true);
    expect(isLatexBuildArtifact('main_pocketpills_ai_engineer.txt')).toBe(true);
    expect(isLatexBuildArtifact('main_pocketpills_ai_engineer.synctex.gz')).toBe(true);
  });

  it('never matches sources, PDFs or the shared template family', () => {
    expect(isLatexBuildArtifact('main_script_assist_full_stack_engineer.tex')).toBe(false);
    expect(isLatexBuildArtifact('main_script_assist_full_stack_engineer.pdf')).toBe(false);
    expect(isLatexBuildArtifact('main.aux')).toBe(false);
    expect(isLatexBuildArtifact('main.tex')).toBe(false);
  });
});

describe('normUrl', () => {
  it('strips query, fragment and trailing slashes', () => {
    expect(normUrl('HTTPS://Example.com/jobs/1/?x=1#y')).toBe('https://example.com/jobs/1');
  });
});
