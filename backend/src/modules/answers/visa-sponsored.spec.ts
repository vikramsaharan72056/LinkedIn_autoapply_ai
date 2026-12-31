import { visaAnswerForSponsoredJob } from './answer.service';

// Owner rule 2026-12-28: on-site jobs abroad that sponsor the visa get truthful visa answers.
describe('visa answers for a sponsored job abroad', () => {
  const yn = ['Yes', 'No'];
  const a = (label: string, options: string[] = yn, field: { type?: string; maxLength?: number } = {}) => visaAnswerForSponsoredJob(label, field, options)?.answer;
  it('says it needs sponsorship', () => {
    expect(a('Will you now or in the future require sponsorship for employment visa status?')).toBe('Yes');
    expect(a('Do you need visa sponsorship to work in Germany?')).toBe('Yes');
    expect(a('Sponsorship required?')).toBe('Yes');
  });
  it('says it is not yet authorised there', () => {
    expect(a('Are you legally authorized to work in the Netherlands?')).toBe('No');
    expect(a('Do you have the right to work in the UK?')).toBe('No');
    expect(a('Can you work in Germany without sponsorship?')).toBe('No');
    expect(a('Do you hold a valid work permit for the EU?')).toBe('No');
  });
  it('writes a sentence for a text box', () => {
    expect(a('Visa sponsorship requirements', [], { type: 'textarea' })).toMatch(/Indian citizen and will need visa sponsorship/);
  });
});
