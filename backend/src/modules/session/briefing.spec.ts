import { linkedInAgeDays, spokenBriefing, stepForStage, threadsNeedingReply, BriefingItem } from './briefing';

const now = new Date(2026, 11, 30, 13, 0); // Wed 30 Dec 2026

describe('briefing', () => {
  it('reads LinkedIn list times', () => {
    expect(linkedInAgeDays('2:01 AM', now)).toBe(0);
    expect(linkedInAgeDays('Dec 29', now)).toBe(1);
    expect(linkedInAgeDays('Mon', now)).toBe(2);
    expect(linkedInAgeDays('Nov 2', now)).toBe(58);
    expect(linkedInAgeDays('Dec 31', new Date(2027, 0, 2))).toBe(2); // last year's date
    expect(linkedInAgeDays('something', now)).toBeNull();
  });

  it('keeps recent threads where the other person wrote last, drops own messages and ads', () => {
    const threads = [
      { name: 'Garima Singh', time: '2:01 AM', snippet: 'Garima: Hi VIKRAM, I reviewed your application for our AI Trainer job' },
      { name: 'Ana María Mevius', time: 'Dec 29', snippet: 'Thanks for applying!' },
      { name: 'Omprakash Mishra', time: 'Dec 27', snippet: "You: Hi I'm excited to apply" },
      { name: 'Dhaval Trivedi', time: 'Dec 24', snippet: 'Sponsored • Top Mentors Reviewed You Profile' },
      { name: 'Rahul Sarkur', time: 'Dec 19', snippet: 'You sent an attachment' },
      { name: 'Old Recruiter', time: 'Dec 10', snippet: 'Old: are you available?' },
    ];
    // expect(threadsNeedingReply(threads, 7, now).map((t) => t.name)).toEqual(['Garima Singh', 'Ana María Mevius']);
    // 2026-12-30: "Thanks for applying!" and rejections need nothing from the owner.
    expect(threadsNeedingReply(threads, 7, now).map((t) => t.name)).toEqual(['Garima Singh']);
    expect(threadsNeedingReply([{ name: 'Ashwin S. S', time: 'Dec 28', snippet: 'Ashwin: This position requires an MSc in Physics. Hence I will not be able to take your application any further.' }], 7, now)).toEqual([]);
  });

  it('gives a step per stage', () => {
    expect(stepForStage('assessment')).toMatch(/assessment/);
    expect(stepForStage('whatever')).toBe('Read it and decide');
  });

  it('speaks new items first and counts older ones', () => {
    const mk = (who: string, isNew: boolean): BriefingItem => ({ key: who, source: 'linkedin_message', who, about: 'AI Trainer next steps', step: 'Read the message on LinkedIn and reply', isNew });
    const text = spokenBriefing([mk('Garima Singh', true), mk('Old One', false)]);
    expect(text).toMatch(/1 new reply needs you/);
    expect(text).toMatch(/LinkedIn message from Garima Singh/);
    expect(text).toMatch(/1 older item is still open/);
    expect(spokenBriefing([])).toMatch(/no new replies/);
  });
});
