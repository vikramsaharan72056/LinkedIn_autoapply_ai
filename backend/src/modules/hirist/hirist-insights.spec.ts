import { ageDays, parseAppliedJobs, postedAtFrom, statusKind, THIRD_PARTY, titleKey } from './hirist-insights';

describe('postedAtFrom', () => {
  const at = new Date('2026-11-17T10:00:00Z');
  it('reads exact dates', () => {
    expect(postedAtFrom('16/11/2026', at)!.toISOString().slice(0, 10)).toBe('2026-11-16');
    expect(postedAtFrom('2-11-2026', at)!.toISOString().slice(0, 10)).toBe('2026-11-02');
  });
  it('reads relative texts from when they were read', () => {
    expect(ageDays(postedAtFrom('3 days ago', at), at)).toBe(3);
    expect(ageDays(postedAtFrom('2 weeks ago', at), at)).toBe(14);
    expect(ageDays(postedAtFrom('1 month ago', at), at)).toBe(30);
    expect(ageDays(postedAtFrom('today', at), at)).toBe(0);
    expect(postedAtFrom('', at)).toBeNull();
  });
});

describe('parseAppliedJobs', () => {
  const text = [
    'Title', 'Application Date', 'Views', 'Applications', 'Recruiter Actions', 'Status', 'Actions',
    'Opcenter Developer - LIMS Platform', '12-11-2026', '339', '21', '0', 'Applied/Sent', 'Follow Up',
    'Kishore Kolse', 'Human Resources Consultant at AGILE', 'Last Active: 12 Nov 2026', 'View Detailed Insights', 'Posted on: 12-11-2026',
    'Nest.js Developer - Node.js', '28-10-2026', '348', '348', '267', 'Viewed', 'Follow Up',
    'Recruiter', 'HR at X', 'Last Active: NA as recruiter has posted this job through third party tool.', 'View Detailed Insights', 'Posted on: 20-10-2026',
  ].join('\n');
  it('reads each row', () => {
    const rows = parseAppliedJobs(text);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ title: 'Opcenter Developer - LIMS Platform', applications: 21, recruiterActions: 0, status: 'Applied/Sent', recruiter: 'Kishore Kolse', postedOn: '12-11-2026' });
    expect(rows[1]).toMatchObject({ status: 'Viewed', recruiterActions: 267 });
    expect(rows[0].recruiterRole).toBe('Human Resources Consultant at AGILE');
    expect(THIRD_PARTY.test(rows[1].lastActive)).toBe(true);
  });
  it('reads the recruiter of an opened row (no Follow Up button)', () => {
    const t = ['Title', 'React.js & TypeScript Developer', '20-10-2026', '3709', '1', '0', 'Downloaded', 'Chandan Kumar', 'Founder at HiringBlaze', 'Last Active: 15 Nov 2026', 'View Detailed Insights', 'Posted on: 17-10-2026'].join('\n');
    expect(parseAppliedJobs(t)[0]).toMatchObject({ status: 'Downloaded', recruiter: 'Chandan Kumar', recruiterRole: 'Founder at HiringBlaze' });
  });
});

describe('statusKind / titleKey', () => {
  it('maps statuses', () => {
    expect(statusKind('Applied/Sent')).toBe('none');
    expect(statusKind('Downloaded')).toBe('downloaded');
    expect(statusKind('Not suitable')).toBe('rejected');
    expect(statusKind('Shortlisted')).toBe('shortlisted');
  });
  it('matches titles loosely', () => {
    expect(titleKey('Full Stack Engineer - Node.js/React.js (3-5 yrs)')).toBe(titleKey('Full Stack Engineer - Node.js/React.js'));
  });
});
