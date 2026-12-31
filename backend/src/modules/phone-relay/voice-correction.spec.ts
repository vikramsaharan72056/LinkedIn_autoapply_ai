import { correctedNumber, stripPhoneEcho } from './phone-relay.service';

describe('voice corrections (2026-12-30 phone test: 4 was heard as 5 again and again)', () => {
  it('takes the number the owner means, not the one he rejects', () => {
    expect(correctedNumber("It's 4, not 5")).toBe('4');
    expect(correctedNumber('not 5, four')).toBe('4');
    expect(correctedNumber("Don't send it. It's 4, not 5.")).toBe('4');
    expect(correctedNumber('I told you 4 years, not 5')).toBe('4');
    expect(correctedNumber('no 5')).toBeNull();
    expect(correctedNumber('about five years')).toBe('5');
  });

  it("removes the phone's own read-back that the microphone picked up", () => {
    const heard = 'I understood your answer as: 5. Say yes to send it, or tell me the right answer. but I told you 4 years, not 5';
    const clean = stripPhoneEcho(heard, 'I understood your answer as: 5. Say yes to send it, or tell me the right answer.');
    expect(clean).not.toMatch(/understood/i);
    expect(correctedNumber(clean)).toBe('4');
  });

  it('removes the practice question and its intro', () => {
    const heard = 'This is a practice question. How many years of experience do you have as a software developer? You can talk it through with me. Nothing is sent anywhere. 4 years';
    expect(correctedNumber(stripPhoneEcho(heard))).toBe('4');
  });
});

import { isBackgroundSpeech } from './phone-relay.service';

describe('only English is an instruction (owner rule 2026-12-30)', () => {
  it('treats Hindi or other scripts as background', () => {
    expect(isBackgroundSpeech('अगर आप बैकएंड डेवलपमेंट सीखना चाहते हो')).toBe(true);
    expect(isBackgroundSpeech('फास्ट एपीआई का course है 4')).toBe(true);
  });
  it('keeps English and short Latin-script answers', () => {
    expect(isBackgroundSpeech("It's 4, not 5")).toBe(false);
    expect(isBackgroundSpeech('haan')).toBe(false);
    expect(isBackgroundSpeech('4')).toBe(false);
  });
});
