import { fitsQuestionKind, isFormatOnlyRejection, isGroundedSource, rewriteIsGrounded, templateReshape } from './answer-reshape';
import { rejectAnswer } from './answer-guard';

describe('answer reshape (owner 2026-12-31: let the AI fit a known fact to the field)', () => {
  it('only format rejections of the owner\'s facts are reshaped', () => {
    expect(isFormatOnlyRejection('a 2-word answer to a question that needs sentences')).toBe(true);
    expect(isFormatOnlyRejection('an academic grade, which is not in the master resume (the owner answers these)')).toBe(false);
    expect(isGroundedSource('profile')).toBe(true);
    expect(isGroundedSource('answer-bank')).toBe(true);
    expect(isGroundedSource('local-model')).toBe(false);
  });

  it('accepts re-wording and refuses invented details', () => {
    expect(rewriteIsGrounded('Immediately available', 'I am available to join immediately, with no notice period.')).toBe(true);
    expect(rewriteIsGrounded('Immediately available', 'I can join within 15 days.')).toBe(false); // new number
    expect(rewriteIsGrounded('Immediately available', 'I can join from January.')).toBe(false); // new month
    expect(rewriteIsGrounded('20 LPA', 'My expected CTC is 20 LPA.')).toBe(true);
    expect(rewriteIsGrounded('20 LPA', 'My expected CTC is 25 LPA.')).toBe(false);
    expect(rewriteIsGrounded('No', 'Yes, I am happy to.')).toBe(false); // flipped
    expect(rewriteIsGrounded('Gurugram', 'I live in Gurugram, see https://example.com')).toBe(false);
  });

  it('has a fixed wording for the notice period when the model is down', () => {
    const t = templateReshape('What is your notice period?', 'Immediately available')!;
    expect(t).toMatch(/immediately/);
    expect(rejectAnswer({ label: 'Tell us about your availability to start in this role', type: 'textarea' }, t, 'profile')).toBeNull();
  });
});

describe('right fact for the question (JDE Peet\'s 2026-12-31)', () => {
  const q = "What is your notice period at your current employer? If you haven't got a notice period, please provide the earliest start date possible.";
  it('a notice question takes the availability fact, not a job\'s dates or a bare yes', () => {
    expect(fitsQuestionKind(q, 'Immediately available')).toBe(true);
    expect(fitsQuestionKind(q, '9 months (Apr 2026 – Present)')).toBe(false);
    expect(fitsQuestionKind(q, 'Yes')).toBe(false);
    expect(fitsQuestionKind('Describe your project', 'anything')).toBe(true);
  });
});
