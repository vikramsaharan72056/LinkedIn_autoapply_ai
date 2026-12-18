import { AnswerService } from './answer.service';

describe('years-of-experience questions', () => {
  const now = new Date().getFullYear();

  it('recognises years questions and leaves calendar-year questions alone', () => {
    expect(AnswerService.isYearsQuestion('How many years of hands-on production Node.js development experience do you have?')).toBe(true);
    expect(AnswerService.isYearsQuestion('Years of experience with React?')).toBe(true);
    expect(AnswerService.isYearsQuestion('Total years of experience')).toBe(true);
    expect(AnswerService.isYearsQuestion('Which year did you graduate?')).toBe(false);
    expect(AnswerService.isYearsQuestion('Year')).toBe(false);
    expect(AnswerService.isYearsQuestion('Expected CTC in LPA')).toBe(false);
  });

  it('extracts a count of years from free text', () => {
    expect(AnswerService.yearsFromText('3 years (2023-2026)')).toBe(3);
    expect(AnswerService.yearsFromText('2-3 years')).toBe(3);
    expect(AnswerService.yearsFromText('18 months')).toBe(1.5);
    expect(AnswerService.yearsFromText('since 2024')).toBe(now - 2024);
    expect(AnswerService.yearsFromText('2023-2026')).toBe(3);
    expect(AnswerService.yearsFromText('4')).toBe(4);
  });

  it('rejects a bare calendar year so the next source answers instead', () => {
    expect(AnswerService.yearsFromText('2024')).toBeNull();
    expect(AnswerService.yearsFromText('2026')).toBeNull();
    expect(AnswerService.yearsFromText('')).toBeNull();
  });
});
