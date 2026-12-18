import { ConvItem, domainKey, groupConversations } from './conversations';

let n = 0;
const item = (p: Partial<ConvItem> & { kind: string; at: string }): ConvItem => ({
  id: `r${++n}`,
  applicationId: null,
  fromAddress: 'someone@example.com',
  fromName: '',
  subject: '',
  snippet: '',
  company: null,
  title: null,
  needsOwner: ['assessment', 'interview', 'offer', 'recruiter_reply', 'update'].includes(p.kind),
  handledAt: null,
  receivedAt: new Date(p.at),
  ...p,
});

describe('groupConversations', () => {
  it('shows three Salud interview emails as one open conversation, headline = newest', () => {
    const salud = { applicationId: 'app-salud', fromAddress: 'jjacobe@saludhealthcare.com', fromName: 'John Rey Jacobe', company: 'Salud Healthcare' };
    const convs = groupConversations([
      item({ ...salud, kind: 'interview', at: '2026-11-06T16:00Z', subject: 'Interview Invite - Full Stack Engineer' }),
      item({ ...salud, kind: 'interview', at: '2026-11-06T14:00Z', subject: 'Re: Initial Screening' }),
      item({ ...salud, kind: 'interview', at: '2026-11-06T10:00Z', subject: 'Initial Screening', needsOwner: true }),
      item({ ...salud, kind: 'viewed', at: '2026-11-05T10:00Z' }),
    ]);
    expect(convs).toHaveLength(1);
    expect(convs[0].stage).toBe('interview');
    expect(convs[0].needsOwner).toBe(true);
    expect(convs[0].headline.subject).toBe('Interview Invite - Full Stack Engineer');
  });

  it('ties a recruiter, her LinkedIn messages and the Ropes reminders together, and her rejection closes it', () => {
    const title = 'Full Stack Software Engineer (Python & React)';
    const convs = groupConversations([
      item({ kind: 'recruiter_reply', at: '2026-10-13T19:16Z', fromAddress: 'ramya.keerthi@itmmi.com', fromName: 'Ramya Keerthi', subject: `Looking for ${title}, f`, body: 'One of our clients is looking for a Full Stack Software Engineer (Python & React).' }),
      item({ kind: 'recruiter_reply', at: '2026-11-03T16:04Z', fromAddress: 'hit-reply@linkedin.com', fromName: 'Ramya R', title, subject: `Message replied: ${title}` }),
      item({ kind: 'assessment', at: '2026-11-03T15:53Z', fromAddress: 'ramya.keerthi@itmmi.com', fromName: 'Ramya Keerthi', subject: 'RE: Complete your assessment early', body: 'You have been invited to complete an online video-based assessment from RopesAI on behalf of Mitchell Martin.' }),
      item({ kind: 'assessment', at: '2026-11-04T15:48Z', fromAddress: 'team+mmi@ropes.ai', fromName: 'Mitchell Martin via Ropes', subject: 'Reminder: Your Interview with Mitchell Martin' }),
      item({ kind: 'rejected', at: '2026-11-04T21:26Z', fromAddress: 'ramya.keerthi@itmmi.com', fromName: 'Ramya Keerthi', subject: 'RE: Complete your assessment early', body: 'we regret to inform you' }),
      item({ kind: 'assessment', at: '2026-11-06T21:31Z', fromAddress: 'team+mmi@ropes.ai', fromName: 'Mitchell Martin via Ropes', subject: 'Reminder: Your Interview with Mitchell Martin' }),
    ]);
    expect(convs).toHaveLength(1);
    expect(convs[0].stage).toBe('rejected');
    expect(convs[0].needsOwner).toBe(false);
    expect(convs[0].closedBy?.kind).toBe('rejected');
    // Every open to-do on it, including the reminder after the rejection, is superseded.
    expect(convs[0].superseded.map((s) => s.kind).sort()).toEqual(['assessment', 'assessment', 'assessment', 'recruiter_reply', 'recruiter_reply']);
  });

  it('reopens a rejected conversation only for an interview or offer', () => {
    const base = { applicationId: 'a1', company: 'Acme Corp' };
    const convs = groupConversations([
      item({ ...base, kind: 'rejected', at: '2026-11-01T10:00Z' }),
      item({ ...base, kind: 'interview', at: '2026-11-02T10:00Z' }),
    ]);
    expect(convs[0].stage).toBe('interview');
    expect(convs[0].needsOwner).toBe(true);
  });

  it('keeps two applications at one company apart', () => {
    const convs = groupConversations([
      item({ kind: 'rejected', at: '2026-11-01T10:00Z', applicationId: 'a1', company: 'Acme Corp', fromAddress: 'hr@acme.com' }),
      item({ kind: 'interview', at: '2026-11-02T10:00Z', applicationId: 'a2', company: 'Acme Corp', fromAddress: 'hr@acme.com' }),
    ]);
    expect(convs).toHaveLength(2);
    expect(convs.find((c) => c.headline.applicationId === 'a2')?.needsOwner).toBe(true);
  });

  it('does not merge different employers that share Gmail or an ATS', () => {
    const convs = groupConversations([
      item({ kind: 'assessment', at: '2026-11-01T10:00Z', fromAddress: 'do-not-reply@coderbyte.com', fromName: 'Coderbyte', company: 'Particle41' }),
      item({ kind: 'assessment', at: '2026-11-02T10:00Z', fromAddress: 'do-not-reply@coderbyte.com', fromName: 'Coderbyte', company: 'Other Labs' }),
      item({ kind: 'recruiter_reply', at: '2026-11-02T10:00Z', fromAddress: 'a.person@gmail.com' }),
      item({ kind: 'recruiter_reply', at: '2026-11-02T11:00Z', fromAddress: 'b.person@gmail.com' }),
    ]);
    expect(convs).toHaveLength(4);
  });
});

describe('test submitted', () => {
  it('closes the assessment to-dos before the confirmation, not a later interview', () => {
    const base = { applicationId: 'p41', company: 'Particle41' };
    const convs = groupConversations([
      item({ ...base, kind: 'assessment', at: '2026-11-03T10:00Z', subject: 'Particle41 LLC invites you to take an assessment' }),
      item({ ...base, kind: 'assessment', at: '2026-11-03T11:00Z', subject: 'We want to hear from you' }),
      item({ ...base, kind: 'assessment_done', at: '2026-11-10T06:31Z', subject: 'Assessment submitted for Particle41 LLC' }),
    ]);
    expect(convs[0].stage).toBe('assessment_done');
    expect(convs[0].needsOwner).toBe(false);
    expect(convs[0].superseded).toHaveLength(2);
    const later = groupConversations([
      item({ ...base, kind: 'assessment', at: '2026-11-03T10:00Z' }),
      item({ ...base, kind: 'assessment_done', at: '2026-11-10T06:31Z' }),
      item({ ...base, kind: 'interview', at: '2026-11-11T06:31Z' }),
    ]);
    expect(later[0].stage).toBe('interview');
    expect(later[0].needsOwner).toBe(true);
    expect(later[0].headline.kind).toBe('interview');
  });
});

describe('domainKey', () => {
  it('reads the employer label and ignores shared domains', () => {
    expect(domainKey('jjacobe@saludhealthcare.com')).toBe('saludhealthcare');
    expect(domainKey('x@talent.acme.co.in')).toBe('acme');
    expect(domainKey('x@gmail.com')).toBeNull();
    expect(domainKey('team+mmi@ropes.ai')).toBeNull();
    expect(domainKey('no-reply@us.greenhouse-mail.io')).toBeNull();
  });
});
