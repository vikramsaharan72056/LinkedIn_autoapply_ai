import * as fs from 'fs';
import * as path from 'path';
import { ScreeningComposer } from './hirist-screening';

/**
 * The composer against the recruiter questions observed on a real Hirist screening page (WowJobs, 2026-10-26),
 * using the owner's master resume. Fact questions must resolve with high confidence; prose questions must
 * produce a grounded, bounded answer. Set SCREENING_PRINT=1 to see the answers.
 */
describe('ScreeningComposer', () => {
  const file = path.resolve(__dirname, '..', '..', '..', '..', 'resumes', 'Master_Resume.txt');
  const master = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const composer = new ScreeningComposer(master || 'Years by technology: React 4, Node.js 4, Python 3. No production experience with Java, Kafka.\nLocation: Ahmedabad, India.\nNotice period: 30 days.\nCurrent CTC: 8 LPA.\nExpected CTC: 12-15 LPA.\n- Built REST APIs in Node.js with JWT authentication and logging for 1,000+ users.\n');

  // These need the owner's real master (resumes/ is private, so CI has only the fallback above): skipped without it.
  const withMaster = master ? it : it.skip;

  const questions = [
    '1. How many years of hands-on experience do you have with Node.js and React? Which React concepts do you use regularly (Hooks, Redux/RTK, TypeScript)?',
    '2. Have you independently built REST APIs in Node.js? What kind of authentication, middleware, logging, or exception handling have you implemented?',
    '3. Which databases have you worked with (PostgreSQL/MongoDB)? Have you handled query optimization, performance tuning, or database migrations?',
    "4. What is your experience with Kafka, Docker, CI/CD pipelines, and AWS? Can you briefly describe how you've used them in your current project?",
    '5. Have you used any AI coding assistants or LLM tools such as GitHub Copilot, ChatGPT, Cursor, Claude, or Amazon Q? How do you use them in development?',
    '6. Current Location?',
    '7. CCTC?',
    '8. ECTC?',
    '9. Official Notice Period?',
  ];

  it('parses the master facts', () => {
    expect(composer.yearsByTech.size).toBeGreaterThan(2);
    expect(composer.facts.notice).toBeTruthy();
  });

  withMaster('answers every observed question within 500 characters', () => {
    for (const q of questions) {
      const a = composer.compose(q, 500);
      if (process.env.SCREENING_PRINT) console.log(`\nQ: ${q}\nA (${a?.confidence}): ${a?.answer}\n   [${a?.note}]`);
      expect(a).not.toBeNull();
      expect(a!.answer.length).toBeLessThanOrEqual(500);
      expect(a!.answer.length).toBeGreaterThan(3);
    }
  });

  withMaster('fact questions are high confidence and prose questions are grounded', () => {
    expect(composer.compose('CCTC?')!.confidence).toBeGreaterThanOrEqual(0.9);
    expect(composer.compose('Official Notice Period?')!.confidence).toBeGreaterThanOrEqual(0.9);
    expect(composer.compose('Current Location?')!.confidence).toBeGreaterThanOrEqual(0.9);
    const kafka = composer.compose(questions[3])!;
    expect(kafka.answer).toMatch(/Kafka/);
    expect(kafka.confidence).toBeGreaterThanOrEqual(0.7);
    expect(composer.compose('Tell us about your hobbies and favourite films')!.confidence).toBeLessThan(0.5);
  });

  withMaster('respects units and picks the right option (ConveGenius case)', () => {
    expect(composer.compose('What is your current CTC in Lacs per annum?')!.answer).toMatch(/^8\.?$/);
    // Master since Nov 2026: "available immediately" -> the shortest option (NxtWave 7 Dec picked "1 Month").
    expect(composer.pickOption('What is your notice period?', ['15 Days or less', '1 Month', '2 Months', '3 Months', 'More than 3 Months', 'Serving Notice Period'])!.answer).toBe('15 Days or less');
    expect(composer.pickOption('What is your notice period?', ['Immediately Available', '15 days', '1 month'])!.answer).toBe('Immediately Available');
    expect(composer.pickOption('Are you currently residing in Ahmedabad, Gujarat or willing to relocate?', ['Yes', 'No'])!.answer).toBe('Yes');
    expect(composer.compose('Mention last working day if you are serving notice or have resigned already')).toBeNull();
  });

  withMaster('answers the 7 Dec 2026 labels (Workplace, NxtWave)', () => {
    expect(composer.compose('CTC')!.note).toMatch(/current CTC/);
    expect(composer.compose('ECTC')!.note).toMatch(/expected CTC/);
    expect(composer.compose('What is your notice period in Days?')!.answer).toMatch(/^0 days/);
    expect(composer.compose('Are you willing to work 5 days a week from the office in Bangalore or Hyderabad?')!.answer).toMatch(/^Yes\./);
    expect(composer.compose('Are you willing to work from the office in Berlin, Germany?')!.answer).toMatch(/^No\./);
  });
});
