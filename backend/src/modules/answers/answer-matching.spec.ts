import { bestMatch, pickOption, extractSkillFromLabel, normalizeQuestion, declineOption } from './answer-matching';

describe('answer-matching', () => {
  describe('normalizeQuestion', () => {
    it('strips punctuation, case and required markers', () => {
      expect(normalizeQuestion('How many years of experience do you have with React? *')).toBe(
        'how many years of experience do you have with react',
      );
    });
  });

  describe('bestMatch', () => {
    const bank = [
      { question: 'How many years of work experience do you have with React.js?', value: '3' },
      { question: 'What is your notice period?', value: 'Immediate' },
      { question: 'Are you willing to relocate?', value: 'Yes' },
    ];
    it('matches a rephrased question', () => {
      const m = bestMatch('Years of experience with React.js', bank);
      expect(m?.value).toBe('3');
    });
    it('matches exact text', () => {
      expect(bestMatch('What is your notice period?', bank)?.value).toBe('Immediate');
    });
    it('does not match unrelated questions', () => {
      expect(bestMatch('What is your expected CTC?', bank)).toBeNull();
    });
  });

  describe('pickOption', () => {
    const yn = ['Select an option', 'Yes', 'No'];
    it('maps yes/no synonyms', () => {
      expect(pickOption(yn, 'yes')).toBe('Yes');
      expect(pickOption(yn, 'I do not')).toBe('No');
      expect(pickOption(yn, 'true')).toBe('Yes');
    });
    it('ignores placeholder options', () => {
      expect(pickOption(['Select an option'], 'Yes')).toBeNull();
    });
    it('maps numbers into ranges', () => {
      const ranges = ['0-1 years', '2-4 years', '5+ years'];
      expect(pickOption(ranges, '3')).toBe('2-4 years');
      expect(pickOption(ranges, '7')).toBe('5+ years');
      expect(pickOption(ranges, '0')).toBe('0-1 years');
    });
    it('matches partial text', () => {
      expect(pickOption(['Native or bilingual', 'Professional working', 'Elementary'], 'Professional')).toBe('Professional working');
    });
    it('matches country code options', () => {
      expect(pickOption(['United States (+1)', 'India (+91)', 'United Kingdom (+44)'], 'India (+91)')).toBe('India (+91)');
    });
  });

  describe('declineOption', () => {
    it('finds a decline option for demographic questions', () => {
      expect(declineOption(['Male', 'Female', 'I prefer not to say'])).toBe('I prefer not to say');
      expect(declineOption(['Yes', 'No'])).toBeNull();
    });
  });

  describe('extractSkillFromLabel', () => {
    it('extracts the technology from common phrasings', () => {
      expect(extractSkillFromLabel('How many years of work experience do you have with React.js?')).toBe('react.js');
      expect(extractSkillFromLabel('Years of experience in Node.js')).toBe('node.js');
      expect(extractSkillFromLabel('How many years of experience do you have using AWS?')).toBe('aws');
    });
    it('returns null for total experience questions', () => {
      expect(extractSkillFromLabel('How many years of total work experience do you have?')).toBeNull();
    });
  });
});

import { AnswerService } from './answer.service';

describe('AnswerService.expectsNumber', () => {
  it('detects numeric intent from labels', () => {
    expect(AnswerService.expectsNumber({ label: 'Please enter your notice period in days', type: 'text' })).toBe(true);
    expect(AnswerService.expectsNumber({ label: 'Please enter your current ctc in INR', type: 'text' })).toBe(true);
    expect(AnswerService.expectsNumber({ label: 'Please enter your LinkedIn profile URL', type: 'text' })).toBe(false);
  });
});

describe('AnswerService.expectsNumber with error hints', () => {
  it('treats "Invalid input" on a text answer as a numeric box', () => {
    expect(AnswerService.expectsNumber({ label: 'What is your expected CTC?', type: 'text', errorHint: 'Invalid input', previousValue: '12-15 LPA' })).toBe(true);
  });
  it('does not misread "years" as rupees', () => {
    expect(AnswerService.expectsNumber({ label: 'How many years of Software Development experience do you currently have?', type: 'text' })).toBe(true);
  });
});

describe('AnswerService numeric coercion', () => {
  const svc: any = new (AnswerService as any)({ getProfile: () => ({}) }, { isConfigured: () => false });
  const constrain = (label: string, answer: string, errorHint?: string, previousValue?: string) =>
    svc.constrain({ label, type: 'text', errorHint, previousValue }, [], { answer, source: 'profile', confidence: 1 })?.answer;
  it('keeps years as years (no rupee conversion from "years")', () => {
    expect(constrain('How many years of Software Development experience do you currently have?', '3.5')).toBe('4');
  });
  it('converts a LPA answer to INR for an INR box', () => {
    expect(constrain('Please enter your current ctc in INR', '8 LPA')).toBe('800000');
  });
  it('turns a notice range into days', () => {
    expect(constrain('Please enter your notice period in days', '15-30 days')).toBe('30');
  });
  it('fixes a rejected CTC range into INR', () => {
    expect(constrain('What is your expected CTC?', '12-15 LPA', 'Invalid input', '12-15 LPA')).toBe('1500000');
  });
});
