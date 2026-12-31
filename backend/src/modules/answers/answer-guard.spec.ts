import { implausiblePay, isLocationQuestion, isNoticeQuestion, rejectAnswer, rejectForBank } from './answer-guard';

// Questions and answers from the Awesome Motive application (Workable copy, 2026-11-10).
const essay = 'Tell us about one AI feature or system you built that real users use. What did it do, how did you measure the quality of its output, and what did you change to make it better?';
const thirtyMillion = 'If you had access to behavioral data from 30 million websites (form submissions, conversion flows, email engagement, plugin usage), what is the first thing you would build, and why?';
const work = 'Where can we see your work? Share links to your GitHub, a live product, a demo, or anything else you built.';

describe('rejectAnswer', () => {
  it('rejects every bad answer that went to Awesome Motive', () => {
    expect(rejectAnswer({ label: essay }, 'on')).toMatch(/form value/);
    expect(rejectAnswer({ label: thirtyMillion }, 'candidate@example.com')).toMatch(/email/);
    expect(rejectAnswer({ label: 'Desired Annual Pay (in USD)' }, '12')).toMatch(/not a believable/);
  });

  it('accepts what fits the question', () => {
    expect(rejectAnswer({ label: work }, 'https://vikramsaharan72056.github.io/portfolio-new')).toBeNull();
    expect(rejectAnswer({ label: 'Email address' }, 'candidate@example.com')).toBeNull();
    expect(rejectAnswer({ label: 'Desired Annual Pay (in USD)' }, '36000')).toBeNull();
    expect(rejectAnswer({ label: essay }, 'I built a RAG pipeline with multi-model LLM orchestration used by 1,000+ users; I measured answer quality with a review set and cut wrong answers by adding retrieval filters.')).toBeNull();
    expect(rejectAnswer({ label: 'Mobile phone number' }, '9876500001')).toBeNull();
    expect(rejectAnswer({ label: 'How many years of experience do you have with React?' }, '4')).toBeNull();
    // Option pickers are checked against their options elsewhere.
    expect(rejectAnswer({ label: 'How soon can you join us? (Notice Period)', options: ['Immediately / Currently serving notice', '3 months or more'] }, '3 months or more')).toBeNull();
  });

  it('flags short answers to long-form questions', () => {
    expect(rejectAnswer({ label: 'Describe a complex production bug you debugged independently.', type: 'textarea' }, 'Yes')).toMatch(/needs sentences/);
  });
});

describe('implausiblePay', () => {
  it('reads the unit from the question', () => {
    expect(implausiblePay('Expected CTC (in LPA)', '12')).toBeNull();
    expect(implausiblePay('Expected CTC (in LPA)', '1200000')).toMatch(/LPA/);
    expect(implausiblePay('Expected salary (INR per annum)', '1200000')).toBeNull();
    expect(implausiblePay('Expected salary (INR per annum)', '12')).toMatch(/INR/);
    expect(implausiblePay('Expected monthly salary in USD', '3000')).toBeNull();
  });
});

describe('question kinds and the bank', () => {
  it('knows notice and location questions in their real forms', () => {
    expect(isNoticeQuestion('How soon can you join us? (Notice Period)')).toBe(true);
    expect(isNoticeQuestion('What is your earliest start date?')).toBe(true);
    expect(isLocationQuestion('Location (City, Country)')).toBe(true);
    expect(isLocationQuestion('City')).toBe(true);
    expect(isLocationQuestion('Are you comfortable with the location of the office?')).toBe(false);
  });

  it('keeps junk and profile-owned facts out of the bank', () => {
    expect(rejectForBank('on', 'on')).not.toBeNull();
    expect(rejectForBank(essay, 'on')).not.toBeNull();
    expect(rejectForBank('City', 'Chennai, India')).not.toBeNull();
    expect(rejectForBank('What is your notice period?', '15-30 days')).not.toBeNull();
    expect(rejectForBank('Desired Annual Pay (in USD)', '12')).not.toBeNull();
    expect(rejectForBank('Years of experience with full stack development?', '4')).toBeNull();
    expect(rejectForBank('Have you worked hands-on with AWS?', 'Yes')).toBeNull();
  });
});

describe('grade questions (2026-11-13)', () => {
  const { rejectAnswer, isGradeQuestion } = require('./answer-guard');
  it('spots CGPA and percentage questions', () => {
    expect(isGradeQuestion('How much is your CGPA or percentage in the graduation ?')).toBe(true);
    expect(isGradeQuestion('What was your 12th percentage?')).toBe(true);
    // 2026-12-31 setlmint.com: invented "85" for the CET percentile; entrance exams are the owner's to answer.
    expect(isGradeQuestion('Please share your CET Percentile')).toBe(true);
    expect(isGradeQuestion('Please share your JEE Mains/Advanced score')).toBe(true);
    expect(isGradeQuestion('State your rank in Advanced JEE ?')).toBe(true);
    expect(rejectAnswer({ label: 'Please share your CET Percentile' }, '85', 'local-model')).toMatch(/academic grade/);
    expect(rejectAnswer({ label: 'Please share your JEE Mains/Advanced score' }, 'Not applicable: I have not taken JEE Main or JEE Advanced', 'user')).toBeNull();
    expect(isGradeQuestion('How many years of experience do you have with Node.js?')).toBe(false);
    expect(isGradeQuestion('GPA')).toBe(true);
    expect(isGradeQuestion('What percentage of your time was spent on backend?')).toBe(false);
    expect(isGradeQuestion('How many years of experience do you have with React?')).toBe(false);
  });
  it('rejects a machine-made grade, keeps the owner\'s own', () => {
    expect(rejectAnswer({ label: 'How much is your CGPA or percentage in the graduation ?' }, '85', 'local-model')).toBeTruthy();
    expect(rejectAnswer({ label: 'How much is your CGPA or percentage in the graduation ?' }, '85', 'user')).toBeNull();
  });
});

describe('false alarms seen 2026-11-13', () => {
  const { rejectAnswer, isPayQuestion } = require('./answer-guard');
  it('accepts an INR amount for ECTC', () => {
    expect(isPayQuestion('What is your ECTC?')).toBe(true);
    expect(rejectAnswer({ label: 'What is your ECTC?' }, '1500000')).toBeNull();
  });
  it('accepts a duration for an overall-experience question', () => {
    expect(rejectAnswer({ label: 'What is your overall fulltime experience as a Senior Fullstack Engineer with React and Node?' }, '4-5 years')).toBeNull();
  });
});

describe('notice wording seen 2026-11-13', () => {
  const { isNoticeQuestion } = require('./answer-guard');
  it('spots "How soon you can join ?"', () => {
    expect(isNoticeQuestion('How soon you can join ?')).toBe(true);
    expect(isNoticeQuestion('How soon can you join?')).toBe(true);
  });
});

describe('short factual answers in a textarea (2026-12-31 PDI Technologies notice period)', () => {
  const { rejectAnswer, isLongForm } = require('./answer-guard');
  it('accepts "Immediately available" for a notice-period textarea', () => {
    expect(isLongForm({ label: 'What is your notice period?', type: 'textarea' })).toBe(false);
    expect(rejectAnswer({ label: 'What is your notice period?', type: 'textarea' }, 'Immediately available', 'profile')).toBeNull();
    expect(rejectAnswer({ label: 'When can you join?', type: 'textarea' }, 'Immediately', 'profile')).toBeNull();
    expect(rejectAnswer({ label: 'What is your expected CTC?', type: 'textarea' }, '20 LPA', 'profile')).toBeNull();
    expect(rejectAnswer({ label: 'Current location', type: 'textarea' }, 'Gurugram', 'profile')).toBeNull();
  });
  it('still wants sentences for real long-form questions', () => {
    expect(isLongForm({ label: 'Describe a project you are proud of', type: 'textarea' })).toBe(true);
  });
});
