import { preScore, parseApplicants } from './prescore';

const filters = {
  targetRoles: ['Full Stack', 'Backend', 'Node'],
  targetTechStack: ['React', 'NestJS', 'TypeScript', 'AWS'],
  excludeCompanies: ['Spammy Corp'],
  requireRemote: false,
  maxApplicants: 0,
};

describe('preScore', () => {
  it('scores a strong match high and eligible', () => {
    const r = preScore(
      {
        title: 'Full Stack Developer (React + NestJS)',
        company: 'Acme',
        location: 'Remote',
        jdText: 'We use React, NestJS, TypeScript on AWS.',
        isEasyApply: true,
        alreadyApplied: false,
        applicantsText: '12 applicants',
      },
      filters,
    );
    expect(r.eligible).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(r.reasons.join(' ')).toMatch(/Role match/);
  });

  it('marks non Easy Apply and already applied jobs ineligible', () => {
    const base = { title: 'Backend Engineer', company: 'Acme', jdText: 'Node', alreadyApplied: false, isEasyApply: false };
    expect(preScore(base, filters).eligible).toBe(false);
    expect(preScore({ ...base, isEasyApply: true, alreadyApplied: true }, filters).eligible).toBe(false);
  });

  it('excludes configured companies', () => {
    const r = preScore({ title: 'Node Developer', company: 'Spammy Corp Pvt Ltd', isEasyApply: true, alreadyApplied: false }, filters);
    expect(r.eligible).toBe(false);
    expect(r.reasons).toContain('Excluded company');
  });

  it('penalises senior titles and interns', () => {
    const senior = preScore({ title: 'Principal Architect', company: 'A', isEasyApply: true, alreadyApplied: false }, filters);
    const intern = preScore({ title: 'Backend Intern', company: 'A', isEasyApply: true, alreadyApplied: false }, filters);
    expect(senior.reasons).toContain('Senior-level title');
    expect(intern.reasons).toContain('Junior-level title');
  });

  it('matches the discipline keyword when the exact role differs', () => {
    const r = preScore(
      { title: 'Backend Developer (Remote)', company: 'A', isEasyApply: true, alreadyApplied: false },
      { ...filters, targetRoles: ['Full Stack Engineer', 'Backend Engineer'] },
    );
    expect(r.reasons.join(' ')).toMatch(/Role keyword: backend/);
    expect(r.reasons).toContain('Remote');
    expect(r.score).toBeGreaterThanOrEqual(40);
  });

  it('respects the remote requirement', () => {
    const r = preScore(
      { title: 'Full Stack', company: 'A', location: 'Bengaluru (On-site)', isEasyApply: true, alreadyApplied: false },
      { ...filters, requireRemote: true },
    );
    expect(r.eligible).toBe(false);
  });
});

describe('parseApplicants', () => {
  it('parses counts', () => {
    expect(parseApplicants('45 applicants')).toBe(45);
    expect(parseApplicants('Over 100 applicants')).toBe(100);
    expect(parseApplicants('1,204 people clicked apply')).toBe(1204);
    expect(parseApplicants(undefined)).toBeNull();
  });
});
