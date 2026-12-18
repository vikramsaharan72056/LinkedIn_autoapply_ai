import * as fs from 'fs';
import * as path from 'path';
import { himalayasFullTime, isFullTime, isOurRoleTitle, fromHimalayas, fromHnComment, himalayasEligible, minYears, parseLiveLeads } from './contract-sources';

const kit = path.resolve(__dirname, '../../../data/contracts/08_Live_Leads_2026-10.md');

describe('parseLiveLeads (Google Jobs 08_Live_Leads)', () => {
  const md = fs.existsSync(kit)
    ? fs.readFileSync(kit, 'utf8')
    : `# Live Leads (found 2026-10-09)
## Tier A: contract roles
| ★ | Lead | Type / Pay | Eligibility | Why it fits | Gaps / risks | Apply | Status |
|---|---|---|---|---|---|---|---|
| ★1 | **Manta Health**: Full Stack Engineering Contractor | 1099/C2C | **India** | Next.js | Deadline **26 Nov**. | [Himalayas](https://himalayas.app/companies/manta-health/jobs/software-engineer) | ✅ Posted 27 Sep |
## Tier B: good fit, but a catch
| Lead | Type / Pay | Eligibility | Catch | Link |
|---|---|---|---|---|
| **Mercor**: Full Stack Engineer (Python, APIs, MCP) | Contract, $80–130/hr | India | 8 hrs/day | [Himalayas](https://himalayas.app/companies/mercor/jobs/x) ✅ |
## White-label agency targets
| Agency | Work | Contact |
|---|---|---|
| **DAC Design** (Sydney) | NUNE | hello@dacdesign.au |`;
  const leads = parseLiveLeads(md);

  it('reads Tier A with link, eligibility and deadline', () => {
    const manta = leads.find((l) => l.company === 'Manta Health')!;
    expect(manta).toMatchObject({ tier: 'A', title: 'Full Stack Engineering Contractor', url: 'https://himalayas.app/companies/manta-health/jobs/software-engineer', eligibility: 'India' });
    expect(manta.deadline?.toISOString().slice(0, 10)).toBe('2026-11-26');
  });

  it('reads Tier B and skips the agency targets', () => {
    expect(leads.find((l) => l.company === 'Mercor')).toMatchObject({ tier: 'B', pay: 'Contract, $80–130/hr' });
    expect(leads.some((l) => /DAC Design/.test(l.company))).toBe(false);
  });
});

describe('Himalayas', () => {
  it('keeps worldwide and India roles, maps fields', () => {
    const j = { title: 'Senior Python Developer', companyName: 'Acme', employmentType: 'Contractor', locationRestrictions: [], guid: 'https://himalayas.app/companies/acme/jobs/x', applicationLink: 'https://himalayas.app/companies/acme/jobs/x?utm_source=api', minSalary: 40, maxSalary: 60, salaryPeriod: 'hourly', currency: 'USD', pubDate: 1794268810 };
    expect(himalayasEligible(j)).toBe(true);
    expect(himalayasEligible({ ...j, locationRestrictions: ['Serbia'] })).toBe(false);
    expect(himalayasEligible({ ...j, locationRestrictions: ['India', 'Nepal'] })).toBe(true);
    expect(fromHimalayas(j)).toMatchObject({ externalId: 'himalayas:https://himalayas.app/companies/acme/jobs/x', url: 'https://himalayas.app/companies/acme/jobs/x', eligibility: 'Worldwide', pay: 'Contractor, USD 40-60 per hour' });
  });
});

describe('Himalayas full-time roles (owner request 2026-12-07)', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const j = { title: 'AI Engineer', companyName: 'Acme', employmentType: 'Full Time', locationRestrictions: ['India'], pubDate: now / 1000 - 3 * 86400 };
  it('keeps recent roles at the owner level that are open to India', () => {
    expect(himalayasFullTime(j, 14, now)).toBe(true);
    expect(himalayasFullTime({ ...j, locationRestrictions: [] }, 14, now)).toBe(true);
    expect(himalayasFullTime({ ...j, title: 'Senior Full Stack Engineer' }, 14, now)).toBe(true);
    expect(himalayasFullTime({ ...j, locationRestrictions: ['Germany'] }, 14, now)).toBe(false);
    expect(himalayasFullTime({ ...j, title: 'Staff AI Engineer' }, 14, now)).toBe(false);
    expect(himalayasFullTime({ ...j, pubDate: now / 1000 - 30 * 86400 }, 14, now)).toBe(false);
    expect(himalayasFullTime({ ...j, employmentType: 'Contractor' }, 14, now)).toBe(false);
  });
  it('takes engineering titles only (first live run, 7 Dec 2026)', () => {
    for (const t of ['Applied AI Engineer - AI Finance Agent', 'Founding engineer', 'Forward Deployed Engineer', 'AI-focused engineering roles', 'Full Stack (Python & React) Developer']) expect(isOurRoleTitle(t)).toBe(true);
    for (const t of ['3D Artist, Roblox', 'AI Trainer  Banking Sector', 'Technical Customer Support Engineer, APAC', 'Deployment Strategist', 'Content Growth Engineer', 'FBS Data Engineer']) expect(isOurRoleTitle(t)).toBe(false);
  });
  it('is told apart from contract leads', () => {
    expect(isFullTime({ pay: 'Full-time contract, $2.5–3k/month' })).toBe(false);
    expect(isFullTime(fromHimalayas(j))).toBe(true);
    expect(isFullTime(fromHimalayas({ ...j, employmentType: 'Contractor' }))).toBe(false);
  });
});

describe('Hacker News', () => {
  it('takes remote contract posts and marks country-limited ones', () => {
    const ok = fromHnComment({ id: 1, text: 'Acme AI | Senior Full Stack Engineer (Python/React) | REMOTE | Contract | $80-120/hr<p>We build RAG tools. Apply: <a href="https://acme.ai/jobs">https://acme.ai/jobs</a>' });
    expect(ok).toMatchObject({ company: 'Acme AI', title: 'Senior Full Stack Engineer (Python/React)', applyUrl: 'https://acme.ai/jobs', pay: '$80-120/hr', eligibility: 'REMOTE' });
    const us = fromHnComment({ id: 2, text: 'Beta | Backend Engineer | REMOTE (US) | Contract' });
    expect(us?.eligibility).toMatch(/^Restricted/);
    expect(fromHnComment({ id: 3, text: 'Gamma | Engineer | ONSITE NYC | Full Time' })).toBeNull();
  });
});

describe('minYears', () => {
  it('reads the lowest years asked', () => {
    expect(minYears('3-5 years of experience')).toBe(3);
    expect(minYears('5+ years building Python')).toBe(5);
    expect(minYears('no years here')).toBeNull();
  });
});
