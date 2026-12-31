import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AnswerService } from './answer.service';
// 2026-11-13 cases: monthly in-hand pay, the owner's grade on a whole-number box.
const master = path.join(os.tmpdir(), 'aa-master-probe.txt');
fs.writeFileSync(master, 'Education: Bachelor of Arts (Psychology), IGNOU, 2016-2020, overall 73.4% (grade given by the user)');
const profile: any = { city: 'Ahmedabad', country: 'India', noticePeriod: 'Immediately available', noticePeriodDays: 0, currentCtcLpa: 8, expectedCtcLpaMin: 12, expectedCtcLpaMax: 15, expectedCtcSingleLpa: 12, totalExperienceYears: 3.5, experienceYears: {}, cannedAnswers: {} };
const settings: any = { getProfile: () => profile, getRaw: () => ({ assessment: { masterResumePath: master }, profile }) };
const svc = new AnswerService(settings, { isLocal: () => false, isConfigured: () => false } as any);
(svc as any).loadBank = () => [];
const ask = (f: any, qa: any[] = []) => svc.resolve({ options: [], required: true, ...f }, { job: { location: 'Pune' } as any, application: { screeningQA: qa } as any }).then((r) => r.answer);

describe('answers seen 2026-11-13', () => {
  it('monthly in-hand pay stays monthly', async () => {
    expect(await ask({ label: 'What is your Salary Expectation monthly inhand ?', type: 'number' })).toBe('100000');
  });
  it('the owner grade, then a whole number when the box rejects the decimal', async () => {
    const qa = [{ question: 'How much is your CGPA or percentage in the graduation ?', answer: '73.4', source: 'user', confidence: 1 }];
    expect(await ask({ label: 'How much is your CGPA or percentage in the graduation ?', type: 'text' }, qa)).toBe('73.4');
    expect(await ask({ label: 'How much is your CGPA or percentage in the graduation ?', type: 'text', errorHint: 'Invalid input', previousValue: '73.4' }, qa)).toBe('73');
  });
  it('a model grade the master does not state is still refused', () => {
    expect((svc as any).masterStates('85')).toBe(false);
    expect((svc as any).masterStates('73')).toBe(true);
  });
});

describe('answers seen 2026-12-11 (LinkedIn failures)', () => {
  const { availabilityKind } = require('./answer-guard');
  it('treats city / days-a-week / face-to-face questions as willingness (yes in India)', () => {
    for (const q of ['Are you comfortable working out of Financial District Hyderabad for 3 days a week?', 'Are you comfortable working from Bangalore?', 'Are you comfortable for face to face interview in Pune?', 'Are you comfortable with 4-5 days in office in Jasola/Okhla area in New Delhi?']) expect(availabilityKind(q)).toBe('relocate');
    expect(availabilityKind('Are you currently living in Pune?')).toBeNull();
  });
  it('reads "(in lacs)" as lakhs', async () => {
    expect(await ask({ label: "What's your current CTC (in lacs) ?", type: 'text' })).toBe('8');
  });
});

describe('years of experience follow the career start (2026-11-20)', () => {
  const { SettingsService } = require('../settings/settings.service');
  const { isOverallExperienceQuestion, rejectForBank } = require('./answer-guard');
  it('works out whole years', () => {
    expect(SettingsService.yearsSince('2022-11', new Date('2026-11-20'))).toBe(4);
    expect(SettingsService.yearsSince('2022-11', new Date('2026-10-20'))).toBe(3);
    expect(SettingsService.yearsSince(undefined)).toBeNull();
  });
  it('purges remembered overall years, keeps the owner\'s and per-skill ones', () => {
    expect(isOverallExperienceQuestion('How many years of total work experience do you have?')).toBe(true);
    expect(isOverallExperienceQuestion('How many years of Engineering experience do you currently have?')).toBe(true);
    expect(isOverallExperienceQuestion('How many years of experience do you have with Kubernetes?')).toBe(false);
    expect(rejectForBank('How many years of total work experience do you have?', '3', 'answer-bank')).toBeTruthy();
    expect(rejectForBank('How many years of total work experience do you have?', '4', 'user')).toBeNull();
  });
  it('answers overall years from the profile before a remembered 3', async () => {
    profile.totalExperienceYears = 4;
    (svc as any).loadBank = () => [{ key: 'k', question: 'How many years of Engineering experience do you currently have?', answer: '3', source: 'answer-bank', updatedAt: '', uses: 1 }];
    expect(await ask({ label: 'How many years of Engineering experience do you currently have?', type: 'text' })).toBe('4');
    (svc as any).loadBank = () => [];
  });
});

describe('overall experience wordings seen in the bank (2026-11-20)', () => {
  const { isOverallExperienceQuestion } = require('./answer-guard');
  it.each([
    ['How many years of total software development experience do you have?', true],
    ['How many years of Software Development experience do you currently have?', true],
    ['How many years of experience do you have in Engineering?', true],
    ['How many years of experience do you have?', true],
    ['Experience in Years', true],
    ['How many years of Full Stack Development Experience do you have ?', true],
    ['How many years of professional full stack software development experience do you have?', true],
    ['Years of experience with TypeScript?', false],
    ['How many years of experience do you have in Python (in Years)?', false],
    ['How many years have you worked on ML or AI systems?', false],
  ])('%s -> %s', (q, want) => expect(isOverallExperienceQuestion(q)).toBe(want));
});

describe('shipped to production with real users (owner rule 2026-11-20)', () => {
  const { isProductionUsersQuestion } = require('./answer-guard');
  it.each([
    ['Have you deployed an application to production that real users use?', true],
    ['Have you shipped a product that is used by real customers?', true],
    ['Have you built and launched an app with active users?', true],
    ['Do you have experience taking a product live with paying customers?', true],
    ['How many users did your production app have?', false],
    ['Have you worked with production databases?', false],
  ])('%s -> %s', (q, want) => expect(isProductionUsersQuestion(q)).toBe(want));
  it('answers Yes on a picker and names both products in text', async () => {
    expect(await ask({ label: 'Have you deployed an application to production that real users use?', type: 'radio', options: ['Yes', 'No'] })).toBe('Yes');
    const t = await ask({ label: 'Describe an app you shipped to production with real users.', type: 'textarea' });
    expect(t).toMatch(/medical bill negotiation/);
    expect(t).toMatch(/app\.veltora\.tech/);
  });
});

describe('available anywhere in India, remote worldwide, any time zone (owner rule 2026-11-20)', () => {
  const { availabilityKind } = require('./answer-guard');
  it.each([
    ['Are you comfortable working in US time zone (EST)?', 'timezone'],
    ['Are you okay with night shifts?', 'timezone'],
    ['Are you willing to work rotational shifts?', 'timezone'],
    ['Can you provide 4 hours of overlap with PST?', 'timezone'],
    ['Are you comfortable working remotely?', 'remote'],
    ['Are you willing to relocate to Bengaluru?', 'relocate'],
    ['Are you comfortable working from our Pune office 5 days a week?', 'relocate'],
    ['Are you currently living in Pune?', null],
    ['What is your current time zone?', null],
  ])('%s -> %s', (q, want) => expect(availabilityKind(q)).toBe(want));
  it('answers Yes, and picks the willing option', async () => {
    expect(await ask({ label: 'Are you okay with night shifts?', type: 'radio', options: ['Yes', 'No'] })).toBe('Yes');
    expect(await ask({ label: 'Are you willing to relocate to Bengaluru?', type: 'radio', options: ['No', 'Yes, I can relocate'] })).toBe('Yes, I can relocate');
    expect(await ask({ label: 'Please describe your availability across time zones and working hours flexibility for this role', type: 'textarea' })).toMatch(/any time zone/);
  });
});

describe('tenure in the current company (2026-11-23)', () => {
  it('spots tenure questions', () => {
    expect(AnswerService.isTenureQuestion('How many years have you been in your current company?')).toBe(true);
    expect(AnswerService.isTenureQuestion('How long have you worked with your current employer?')).toBe(true);
    expect(AnswerService.isTenureQuestion('How many years of professional experience do you have?')).toBe(false);
  });
  it('answers from the current role start, not the total', async () => {
    (svc as any).currentRoleMonths = () => 7;
    expect(await ask({ label: 'How many years have you been in your current company?', type: 'radio', options: ['Less than 1 year', '1–2 years', '2–3 years', '3+ years'] })).toBe('Less than 1 year');
    expect(await ask({ label: 'How many years have you been in your current company?', type: 'text' })).toBe('1');
    expect(await ask({ label: 'How long have you been with your current employer?', type: 'text' })).toBe('7 months');
  });
});

describe('outside India only work-from-home (owner rule 2026-12-07)', () => {
  const ask = (label: string, options: string[] = ['Yes', 'No']) => svc.resolve({ label, options, type: options.length ? 'radio' : 'text', required: true } as any, { job: { location: 'Berlin, Germany' } as any, application: { screeningQA: [] } as any });
  it('says No to relocation or on-site work abroad, Yes in India and to remote', async () => {
    expect((await ask('Are you willing to relocate to Berlin, Germany?')).answer).toBe('No');
    expect((await ask('Are you comfortable working on-site in Dubai?', [])).answer).toMatch(/^No/);
    expect((await ask('Are you willing to relocate to Bengaluru?')).answer).toBe('Yes');
    expect((await ask('Are you open to working remotely for a team in Germany?')).answer).toBe('Yes');
  });
});

describe('current CTC only when required (owner rule 2026-11-25)', () => {
  const { isCurrentCtcQuestion, SKIP_OPTIONAL, isPayQuestion } = require('./answer-guard');
  const full = (f: any) => svc.resolve({ options: [], ...f }, { job: { location: 'Pune' } as any, application: { screeningQA: [] } as any });
  it('recognises current-CTC questions, not expected ones', () => {
    expect(isCurrentCtcQuestion('What is your current CTC?')).toBe(true);
    expect(isCurrentCtcQuestion('CCTC (in LPA)')).toBe(true);
    expect(isCurrentCtcQuestion('Current annual salary in INR')).toBe(true);
    expect(isCurrentCtcQuestion('Expected CTC')).toBe(false);
    expect(isCurrentCtcQuestion('What is your current and expected CTC?')).toBe(false);
    expect(isCurrentCtcQuestion('Current location')).toBe(false);
  });
  it('leaves an optional current-CTC box blank on purpose', async () => {
    const r = await full({ label: 'Current CTC (LPA)', type: 'number', required: false });
    expect(r.answer).toBe('');
    expect(r.note).toBe(SKIP_OPTIONAL);
  });
  it('fills a required or unknown current-CTC box', async () => {
    expect((await full({ label: 'Current CTC (LPA)', type: 'number', required: true })).answer).toBe('8');
    expect((await full({ label: 'Current CTC (LPA)', type: 'number' })).answer).toBe('8');
  });
  it('expected CTC is never skipped', async () => {
    expect((await full({ label: 'Expected CTC (LPA)', type: 'number', required: false })).answer).toBe('12');
  });
  it('"Expected gross fixed" is a pay question', () => {
    expect(isPayQuestion('Expected gross fixed')).toBe(true);
  });
});

describe('answers seen 2026-12-31 (JDE Peet\'s)', () => {
  it('says No to working for the hiring company, even over a remembered Yes', async () => {
    (svc as any).loadBank = () => [{ key: 'k', question: 'Are you currently working for an existing DAZN entity?', answer: 'Yes', source: 'profile', updatedAt: '', uses: 1 }];
    const r = await svc.resolve({ label: 'Are you currently working for an existing DAZN entity?', type: 'radio', options: ['Yes', 'No'], required: true } as any, { job: { company: 'DAZN', location: 'Hyderabad' } as any, application: { screeningQA: [] } as any });
    expect(r.answer).toBe('No');
    (svc as any).loadBank = () => [];
  });
  it('ticks a lone consent box even when a longer remembered consent question says otherwise', async () => {
    (svc as any).loadBank = () => [{ key: 'k', question: 'I declare that I am no less than 16 years old and that I consent to the processing of my personal data', answer: '16', source: 'local-model', updatedAt: '', uses: 1 }];
    expect(await ask({ label: 'I consent', type: 'checkbox' })).toBe('Yes');
    (svc as any).loadBank = () => [];
  });
});
