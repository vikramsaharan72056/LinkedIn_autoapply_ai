import { AppRef, classifyMail, companyKey, MailIn, matchApplication } from './response-classifier';

const mail = (p: Partial<MailIn>): MailIn => ({ fromAddress: '', fromName: '', subject: '', text: '', ...p });
const li = (subject: string, text = '', html = '') => mail({ fromAddress: 'jobs-noreply@linkedin.com', fromName: 'LinkedIn', subject, text, html });
const at = new Date('2026-11-03T10:00:00Z');
const app = (id: string, company: string, title: string, extra: Partial<AppRef> = {}): AppRef => ({ id, company, title, appliedAt: new Date('2026-10-26'), sent: true, ...extra });

// Wording below is taken from real emails in the owner's inbox (Oct-Nov 2026).
describe('classifyMail', () => {
  it('reads LinkedIn job notifications by subject and email-type marker', () => {
    const sent = classifyMail(
      li('VIKRAM, your application was sent to Aurrum Services', 'Your application was sent to Aurrum Services\nProduct Engineer (Full-Stack)\nAurrum Services\nNew York, NY\nView job: https://www.linkedin.com/comm/jobs/view/4477378284/?trackingId=x'),
    );
    expect(sent).toMatchObject({ kind: 'sent', company: 'Aurrum Services', title: 'Product Engineer (Full-Stack)', jobId: '4477378284' });
    expect(classifyMail(li('Your application was viewed by Salud Healthcare'))).toMatchObject({ kind: 'viewed', company: 'Salud Healthcare' });
    const rej = classifyMail(
      li('Your application to Senior Full-Stack Developer, AI Agents (React/TypeScript/Express/Puppeteer) at BusinessMentor.com', 'Your update from BusinessMentor.com', 'lipi=urn%3Ali%3Apage%3Aemail_email_jobs_application_rejected_01%3B'),
    );
    expect(rej).toMatchObject({ kind: 'rejected', company: 'BusinessMentor.com', title: 'Senior Full-Stack Developer, AI Agents (React/TypeScript/Express/Puppeteer)' });
    expect(classifyMail(li('Your application to Full Stack Developer at Scrrum Labs', 'Your update from Scrrum Labs'))?.kind).toBe('update');
    expect(classifyMail(li('VIKRAM, don’t forget to complete your application to Metric Tree Labs'))).toBeNull();
    const inmail = classifyMail(
      mail({ fromAddress: 'hit-reply@linkedin.com', fromName: 'Ramya R', subject: 'Message replied: Full Stack Software Engineer (Python & React)', text: 'Reply\nhttps://www.linkedin.com/messaging/thread/2-NzczZW/\nHello Vikram\nI will call you tomorrow to discuss the next steps.' }),
    );
    expect(inmail).toMatchObject({ kind: 'recruiter_reply', actionUrl: 'https://www.linkedin.com/messaging/thread/2-NzczZW/' });
    expect(classifyMail(mail({ fromAddress: 'jobalerts-noreply@linkedin.com', subject: 'FullStack GenAI Engineer at TruScalar AI' }))).toBeNull();
  });

  it('reads employer and ATS emails by wording', () => {
    const smart = mail({
      fromAddress: 'recruiting@careers.smartworking.io',
      fromName: 'Smart Working',
      subject: 'Grateful for Your Interest — Let\'s Stay Connected',
      text: 'Thank you for your interest in joining SmartWorking and for taking the time to submit your application. After careful consideration, we have decided to move forward with candidates whose background is a closer match for the needs of this position.',
    });
    expect(classifyMail(smart)?.kind).toBe('rejected');
    const coderbyte = mail({
      fromAddress: 'do-not-reply@coderbyte.com',
      subject: 'Particle41 LLC invites you to take an assessment',
      text: 'As part of their evaluation process to give all candidates a fair opportunity, you have been invited by Particle41 LLC to complete an assessment.\nStart Assessment\n[http://url9090.coderbyte.com/ls/click?upn=abc]',
    });
    expect(classifyMail(coderbyte)).toMatchObject({ kind: 'assessment', actionUrl: 'http://url9090.coderbyte.com/ls/click?upn=abc' });
    const salud = mail({
      fromAddress: 'jjacobe@saludhealthcare.com',
      fromName: 'John Rey Jacobe',
      subject: 'Initial Screening – Full Stack Engineer Opportunity at Salud Healthcare',
      text: 'I\'m reaching out regarding your resume submission for the Full Stack Engineer opportunity. I\'d like to schedule a brief 20–30-minute initial screening call via Microsoft Teams. Please let me know which of the following time slots works best for you (EST). Thank you for your interest in Salud Healthcare.',
    });
    expect(classifyMail(salud)?.kind).toBe('interview');
    expect(classifyMail(mail({ fromAddress: 'noreply@candidates.workablemail.com', fromName: 'Workable', subject: 'Thanks for applying to Marketnode', text: 'Your application has been received.' }))?.kind).toBe('acknowledged');
    const salary = mail({
      fromAddress: 'ramya.keerthi@itmmi.com',
      subject: 'Salary Confirmation for Full Stack Software Engineer (Python & React)',
      text: 'Thank you for your interest in the Full Stack Software Engineer opportunity. Before we proceed with your submission, please review the details below. Position Details: Expected Annual Salary',
    });
    expect(classifyMail(salary)?.kind).toBe('recruiter_reply');
    const failedTest = mail({ fromAddress: 'ramya.keerthi@itmmi.com', subject: 'RE: Complete your assessment early', text: 'We regret to inform you that your performance did not meet the required criteria for this position.' });
    expect(classifyMail(failedTest)?.kind).toBe('rejected');
  });

  it('ignores banks, newsletters and job boards, and does not take a moved interview for a rejection', () => {
    expect(classifyMail(mail({ fromAddress: 'alerts@axis.bank.in', subject: 'Your attempt to log into Mobile Banking App could not be processed', text: 'We regret to inform you that your attempt to log into the Mobile Banking App could not be processed.' }))).toBeNull();
    expect(classifyMail(mail({ fromAddress: 'channing@indiehackers.com', subject: "What's New", text: 'hiring founders recruit', bulk: true }))).toBeNull();
    expect(classifyMail(mail({ fromAddress: 'windowsinsiderprogram@e-mails.microsoft.com', subject: '12 years with Windows Insiders', text: 'join our recruiting', bulk: true }))).toBeNull();
    expect(classifyMail(mail({ fromAddress: 'alerts@jobs.shine.com', subject: 'You’re Shortlisted: Please Verify Your Profile', text: 'position' }))).toBeNull();
    expect(classifyMail(mail({ fromAddress: 'team@mercor.com', subject: 'Instant Work Offer', text: 'we are pleased to offer you a role' }))).toBeNull();
    const moved = mail({ fromAddress: 'priya@acme.io', subject: 'Interview time', text: 'Unfortunately we need to move your interview. Could you share your availability for the second round?' });
    expect(classifyMail(moved)?.kind).toBe('interview');
  });
});

describe('matchApplication', () => {
  const apps = [
    app('a1', 'Steps AI', 'AI Software Engineer (Backend)'),
    app('a2', 'Smart Working', 'Senior Frontend Engineer - React/Next.js & AWS'),
    app('a3', 'Particle41', 'Full Stack Javascript Developer', { linkedinJobId: '4470000001' }),
    app('a4', 'Aurrum Services', 'Product Engineer (Full-Stack)', { linkedinJobId: '4477378284', sent: false }),
    app('a5', 'Aurrum Services', 'Senior Backend Engineer', { sent: false }),
    app('a6', 'Sia', 'Senior Full Stack Engineer'),
    app('a7', 'TruScalar AI', 'FullStack GenAI Engineer', { appliedAt: new Date('2026-10-24') }),
    app('a8', 'TruScalar AI', 'Founding Engineer', { appliedAt: new Date('2026-10-31') }),
  ];

  it('normalises company names', () => {
    expect(companyKey('Particle41 LLC')).toBe('particle41');
    expect(companyKey('Smart Working')).toBe('smartworking');
    expect(companyKey('ALP (Computational Finance, AI and Data Engineering)')).toBe('alp');
  });

  it('matches by LinkedIn job id, then company, and uses the title between two jobs at one company', () => {
    const sent = classifyMail(li('VIKRAM, your application was sent to Aurrum Services', 'Your application was sent to Aurrum Services\nProduct Engineer (Full-Stack)\nView job: https://www.linkedin.com/comm/jobs/view/4477378284/'))!;
    expect(matchApplication(sent, li(''), apps, at)).toMatchObject({ app: { id: 'a4' }, how: 'LinkedIn job 4477378284' });
    const viewed = classifyMail(li('Your application was viewed by TruScalar AI'))!;
    expect(matchApplication(viewed, li('Your application was viewed by TruScalar AI'), apps, at)?.app.id).toBe('a8');
    const smart = mail({ fromAddress: 'recruiting@careers.smartworking.io', fromName: 'Smart Working', subject: 'Grateful for Your Interest', text: 'we have decided to move forward with candidates whose background is a closer match for this position' });
    expect(matchApplication(classifyMail(smart)!, smart, apps, at)?.app.id).toBe('a2');
    const coder = mail({ fromAddress: 'do-not-reply@coderbyte.com', subject: 'Particle41 LLC invites you to take an assessment', text: 'To give all candidates a fair opportunity, you have been invited by Particle41 LLC to complete an assessment.' });
    expect(matchApplication(classifyMail(coder)!, coder, apps, at)?.app.id).toBe('a3');
  });

  it('does not match a company name that is an everyday word in the text', () => {
    const m = mail({ fromAddress: 'ramya.keerthi@itmmi.com', fromName: 'Ramya Keerthi', subject: 'Salary Confirmation for Full Stack Software Engineer', text: 'I will call you tomorrow to discuss the next steps in the process for this position.' });
    expect(matchApplication(classifyMail(m)!, m, apps, at)).toBeNull();
    // Short names only count in the sender or subject.
    const sia = mail({ fromAddress: 'notification@sia-partners.com', fromName: 'Sia', subject: 'Thank you for applying to Sia', text: 'application received' });
    expect(matchApplication(classifyMail(sia)!, sia, apps, at)?.app.id).toBe('a6');
  });
});

describe('classifyMail: client and support threads', () => {
  it('does not read a freelance client thread or a support reply as a recruiter', () => {
    const client = mail({ fromAddress: 'jayneel.tvastrtech@gmail.com', fromName: 'Jayneel Dave', subject: 'Re: NDA and GitHub Access Details', text: 'Hi Jayneel, Thank you for this. A few comments on your offer: the user may select one or several areas in the drawing. Run OVERKILL to clean the position of each block. Salary of the team is not in scope.' });
    expect(classifyMail(client)).toBeNull();
    const support = mail({ fromAddress: 'support@wise.com', fromName: 'Wise Support', subject: 'Re: Your Account Review is Complete', text: 'Your account is good to go. Please share your salary slip if asked.' });
    expect(classifyMail(support)).toBeNull();
  });

  it('still reads a recruiter writing about a role', () => {
    const r = mail({ fromAddress: 'bhumi.darji@ethoshr.net', fromName: 'Bhumi Darji / Ethos', subject: 'Opportunity for Software Engineer:: Invixium Access', text: 'Please share your updated resume, current CTC and notice period for this position.' });
    expect(classifyMail(r)?.kind).toBe('recruiter_reply');
  });

  it('reads an assessment result rejection', () => {
    const r = mail({ fromAddress: 'ramya.keerthi@itmmi.com', fromName: 'Ramya Keerthi', subject: 'RE: Complete your assessment early', text: 'After carefully reviewing your results, your performance did not meet the required criteria for this role at this time.' });
    expect(classifyMail(r)?.kind).toBe('rejected');
  });
});

describe('classifyMail: test submitted', () => {
  it('reads Coderbyte\'s submission confirmation and the company', () => {
    const m = mail({ fromAddress: 'do-not-reply@coderbyte.com', fromName: 'Coderbyte', subject: 'Assessment submitted for Particle41 LLC', text: 'Hi, This is your confirmation email letting you know that you have successfully submitted your answers for the Particle41 LLC assessment.' });
    expect(classifyMail(m)).toMatchObject({ kind: 'assessment_done', company: 'Particle41 LLC' });
  });
});


describe('classifyMail: owner action hidden in an acknowledgement', () => {
  it('reads "additional details are required" as an update for the owner', () => {
    const m = mail({ fromAddress: 'noreply@scoutit.co.in', fromName: 'Dinesh from Scoutit', subject: 'Complete your application for Application Developer role!', text: 'Hi Vikram, We received your application for the Application Developer role at IBM. However, a few additional details are required so that your application can be reviewed for the next stage. Apply and submit your complete details here: https://scoutit.in/apply/application-developer-bengaluru-ibm We request you to submit the details by 11th November 2026.' });
    expect(classifyMail(m)).toMatchObject({ kind: 'update' });
  });
});
