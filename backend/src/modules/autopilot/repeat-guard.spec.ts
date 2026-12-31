import { normTitle, repeatProblem } from './repeat-guard';

describe('repeat guard (2026-12-29 CodeRound AI x15)', () => {
  const now = new Date('2026-12-29T10:00:00Z');
  const h = (title: string, day: string, company = 'CodeRound AI') => ({ company, title, at: new Date(day) });
  it('the same role posted again is skipped', () => {
    expect(repeatProblem({ company: 'CodeRound AI', title: 'Founding Platform Engineer' }, [h('Founding Platform Engineer', '2026-12-27')], { maxPerCompany: 2, days: 30, now, skipReposts: true })).toMatch(/posted again/);
    expect(repeatProblem({ company: 'CodeRound AI', title: 'ML Engineer (Up to 30 LPA)' }, [h('ML Engineer (Up to 25 LPA)', '2026-11-29')], { maxPerCompany: 0, days: 30, now, skipReposts: true })).toMatch(/posted again/);
  });
  it('reposts are applied to again by default (owner 2026-12-29)', () => {
    expect(repeatProblem({ company: 'CodeRound AI', title: 'Founding Platform Engineer' }, [h('Founding Platform Engineer', '2026-12-27')], { maxPerCompany: 0, days: 30, now })).toBeNull();
  });
  it('at most N per company in 30 days', () => {
    const hist = [h('AI Engineer', '2026-12-20'), h('Founding Engineer', '2026-12-27')];
    expect(repeatProblem({ company: 'CodeRound AI', title: 'Senior Product Engineer' }, hist, { maxPerCompany: 2, days: 30, now })).toMatch(/2 applications to CodeRound AI/);
    expect(repeatProblem({ company: 'CodeRound AI', title: 'Senior Product Engineer' }, [h('AI Engineer', '2026-10-01')], { maxPerCompany: 2, days: 30, now })).toBeNull();
  });
  it('other companies and owner-shared jobs pass', () => {
    expect(repeatProblem({ company: 'GoML', title: 'Founding Platform Engineer' }, [h('Founding Platform Engineer', '2026-12-27')], { maxPerCompany: 2, days: 30, now })).toBeNull();
    expect(repeatProblem({ company: 'CodeRound AI', title: 'Founding Platform Engineer', ownerShared: true }, [h('Founding Platform Engineer', '2026-12-27')], { maxPerCompany: 2, days: 30, now })).toBeNull();
  });
  it('normTitle', () => {
    expect(normTitle('Senior Frontend Developer (m/w/d)')).toBe('senior frontend developer');
  });
});
