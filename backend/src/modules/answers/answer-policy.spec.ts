import { AnswerService } from './answer.service';

// The questions that went wrong on Awesome Motive (2026-11-10) and their common variants: after the bank purge
// they must be answered by the profile, through resolve() (bank and model never reached).
const profile: any = {
  city: 'Ahmedabad', state: 'Gujarat', country: 'India', openToRelocation: true, openToRemote: true,
  noticePeriod: 'Immediately available', noticePeriodDays: 0, currentCtcLpa: 8, expectedCtcLpaMin: 12, expectedCtcLpaMax: 15, expectedCtcSingleLpa: 12,
  totalExperienceYears: 3.5, experienceYears: {}, cannedAnswers: {},
};
const settings: any = { getProfile: () => profile, getRaw: () => ({ assessment: { masterResumePath: '__none__' }, profile }) };
const ai: any = { isLocal: () => false, isConfigured: () => false };
const svc = new AnswerService(settings, ai);
(svc as any).loadBank = () => [];
const job: any = { location: 'Bengaluru, Karnataka' };
const ask = (label: string, options: string[] = [], type = options.length ? 'radio' : 'text') =>
  svc.resolve({ label, type: type as any, options, required: true }, { job, application: { screeningQA: [] } as any }).then((r) => r.answer);

describe('profile-owned answers (Awesome Motive questions)', () => {
  it('notice period: immediate, whatever the wording', async () => {
    expect(await ask('How soon can you join us? (Notice Period)', ['Immediately / Currently serving notice', '15 days or less', '1 month', '2 months', '3 months or more'])).toBe('Immediately / Currently serving notice');
    expect(await ask('What is your notice period?')).toBe('Immediately available');
    expect(await ask('Notice Period (in Days)', [], 'number')).toBe('0');
    expect(await ask('Are you an immediate joiner?', ['Yes', 'No'])).toBe('Yes');
  });

  it('location: by the job, never another job\'s city', async () => {
    expect(await ask('Location (City, Country)')).toMatch(/ready to relocate/i);
    expect(await ask('City')).toMatch(/Gurugram|relocate/i);
  });

  it('pay in USD: the remote-role figure, never the LPA number', async () => {
    expect(await ask('Desired Annual Pay (in USD)', [], 'number')).toBe('36000');
    expect(await ask('Expected CTC (LPA)', [], 'number')).toBe('12');
  });
});
