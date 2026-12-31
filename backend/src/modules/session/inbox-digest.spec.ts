import { buildDigest, classifyInboxMail, findDeadline, InboxMail, isNothingToDo, taskKey } from './inbox-digest';
import { threadsNeedingReply } from './briefing';

const mail = (p: Partial<InboxMail>): InboxMail => ({ messageId: p.subject || 'x', fromAddress: '', fromName: '', subject: '', text: '', date: '2026-12-31T04:00:00.000Z', seen: true, ...p });

const COINSLIVE = mail({
  fromAddress: 'arjun@example-crypto.in',
  fromName: 'Arjun Mehta',
  subject: 'CoinsLive Full Stack AI Engineer Intern | Reply by 2 PM IST on 31 December',
  text:
    'Hello, Thank you for applying for the Full Stack AI Engineer Intern role at CoinsLive. As part of screening for our one-month training program, please reply to this email with numbered answers to all 12 questions. ' +
    'Your reply must reach arjun@example-crypto.in by 2:00 PM IST (India time) today, Thursday, 31 December 2026. If we do not receive your answers by the deadline, you will not qualify for the next round.',
});

describe('inbox report (owner 2026-12-31)', () => {
  it('never drops an acknowledgement that asks for something (CoinsLive was missed this way)', () => {
    expect(isNothingToDo(`${COINSLIVE.subject} ${COINSLIVE.text}`)).toBe(false);
    expect(isNothingToDo('Thank you for applying! We have received your application and will review it shortly.')).toBe(true);
    expect(isNothingToDo('Unfortunately we regret to inform you that we will not be moving forward.')).toBe(true);
    // the LinkedIn list too
    expect(threadsNeedingReply([{ name: 'Arjun Mehta', time: '4:00 AM', snippet: 'Thank you for applying. Please reply with answers to the 12 questions by 2 PM' }]).length).toBe(1);
  });

  it('makes CoinsLive a task with its deadline, read or not', () => {
    const e = classifyInboxMail(COINSLIVE);
    expect(e.group).toBe('task');
    expect(e.task).toBe('Reply with answers to the 12 screening questions');
    expect(e.deadline).toMatch(/^2(:00)? PM IST/);
    expect(e.seen).toBe(true);
  });

  it('finds deadlines as written', () => {
    expect(findDeadline('Please complete the interview by 31st December, 2026 till 11:59 p.m. CST')).toMatch(/^31st December, 2026 till 11:59 p\.m/);
    expect(findDeadline('3 to 6 hours of work, with up to 7 days from the moment you bid')).toBeUndefined();
    expect(findDeadline('Result within 7 days of your submission')).toBe('within 7 days');
  });

  it('sorts the rest of a real day of mail', () => {
    const g = (p: Partial<InboxMail>) => classifyInboxMail(mail(p)).group;
    expect(g({ fromAddress: 'connect@rampwork.dev', subject: 'Virtual Interview Scheduled - AI Trainer', text: 'Moving forward, you are required to complete this AI Assessment. Please complete the interview by 31st December, 2026 till 11:59 p.m. CST' })).toBe('task');
    expect(g({ fromAddress: 'jobs-noreply@linkedin.com', subject: 'VIKRAM, your application was sent to Antal International' })).toBe('application_update');
    expect(g({ fromAddress: 'noreply@glassdoor.com', subject: 'Java Full Stack Developer at DreamSol and 12 more jobs in Gurgaon, Haryana for you. Apply Now.' })).toBe('job_alert');
    expect(g({ fromAddress: 'info@hirist.com', subject: '10+ Top Tech Jobs Curated for You' })).toBe('job_alert');
    expect(g({ fromAddress: 'info@hirist.com', subject: 'Application Successful: Backend Developer - Node.js (3-5 yrs)', text: 'Thank you for applying!' })).toBe('application_update');
    expect(g({ fromAddress: 'newsletter@techgig.com', subject: 'Ten Indian banks report security outages' })).toBe('noise');
    expect(g({ fromAddress: 'updates@myntra.com', subject: 'Year End Bash: Ends TONIGHT' })).toBe('noise');
    expect(g({ fromAddress: 'noreply@cyberforcehq.com', subject: 'Code for authentication', text: 'Please enter this code EVN29E5S' })).toBe('noise');
    expect(g({ fromAddress: 'no-reply@eu.greenhouse-mail.io', subject: 'Thank you for your Application with Techary', text: "Thank you for applying for the Graduate Developer role at Techary. We've received your application and our team will be reviewing it shortly." })).toBe('application_update');
    const jio = classifyInboxMail(mail({ fromAddress: 'notifications_jiofiber@jio.com', subject: 'Services barred for JioAirFiber connection', text: 'The Internet and Voice services have been barred due to non-payment of Rs. 252.52 for bill dated 21-Dec-26.' }));
    expect(jio.group).toBe('personal');
    expect(jio.task).toContain('Rs 252.52');
    expect(g({ fromAddress: 'notify@biolab.run', subject: 'Your BioLab.run internship: sign in and choose your task', text: 'Sign in and choose your task. Choose your task: sign in, read the confidentiality agreement' })).toBe('task');
  });

  it('puts today-deadlines first and leaves out mail the owner answered', () => {
    const rampwork = { ...classifyInboxMail(mail({ fromAddress: 'connect@rampwork.dev', fromName: 'Rampwork', subject: 'Interview', text: 'Please complete the interview by 31st December, 2026 till 11:59 p.m. CST' })) };
    const coins = classifyInboxMail(COINSLIVE);
    const answered = { ...classifyInboxMail(mail({ fromAddress: 'hr@x.com', subject: 'Please reply', text: 'Please reply to this email' })), replied: true };
    const d = buildDigest([rampwork, answered, coins], 24, new Date('2026-12-31T04:00:00Z'));
    expect(d.tasks.map((t) => t.who)).toEqual(['Arjun Mehta', 'Rampwork']);
    expect(d.total).toBe(3);
    expect(d.spoken).toMatch(/1\. Arjun Mehta: Reply with answers to the 12 screening questions, by 2(:00)? PM IST/);
  });
});

describe('inbox report after the first live run (2026-12-31)', () => {
  const now = new Date('2026-12-31T06:00:00Z');
  it('keeps older mail whose deadline is still ahead, drops dismissed and expired tasks', () => {
    const rampwork = classifyInboxMail(mail({ fromAddress: 'connect@rampwork.dev', fromName: 'Rampwork', subject: 'Interview', date: '2026-12-29T19:28:00Z', text: 'Please complete the interview by 31st December, 2026 till 11:59 p.m. CST' }));
    const oldNoDeadline = classifyInboxMail(mail({ fromAddress: 'hr@x.com', fromName: 'Old HR', subject: 'Hello', date: '2026-12-28T10:00:00Z', text: 'Please reply to this email' }));
    const coins = classifyInboxMail({ ...COINSLIVE, date: '2026-12-30T22:27:00Z' });
    const d = buildDigest([rampwork, oldNoDeadline, coins], 24, now, [taskKey(coins)]);
    expect(d.tasks.map((t) => t.who)).toEqual(['Rampwork']);
    expect(d.total).toBe(1); // counts cover the last 24 hours only
    const late = buildDigest([coins], 24, new Date('2026-12-31T16:00:00Z'));
    expect(late.tasks).toEqual([]); // 2 PM has passed
  });
  it('LinkedIn reminders and no-reply acknowledgements are not tasks', () => {
    expect(classifyInboxMail(mail({ fromAddress: 'jobs-noreply@linkedin.com', subject: 'VIKRAM, don’t forget to complete your application to Waves', text: 'Almost there! Complete your application' })).group).toBe('application_update');
    expect(classifyInboxMail(mail({ fromAddress: 'no-reply@eu.greenhouse-mail.io', subject: 'Thank you for your Application with Techary', text: 'Thank you for applying. Next step: our team will review it within 5 days.' })).group).toBe('application_update');
    expect(classifyInboxMail(mail({ fromAddress: 'notify@biolab.run', subject: 'Your BioLab.run internship: sign in and choose your task', text: 'Thank you for applying. Sign in and choose your task.' })).group).toBe('task');
  });
});
