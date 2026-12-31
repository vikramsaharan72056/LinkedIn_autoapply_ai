import { matchSpokenOption } from './phone-relay.service';

describe('matchSpokenOption (owner 2026-12-29: answer form questions by voice)', () => {
  const yn = ['Yes', 'No'];
  it('takes the exact option, any case', () => {
    expect(matchSpokenOption('yes', yn)).toBe('Yes');
    expect(matchSpokenOption('No.', yn)).toBe('No');
  });
  it('finds the option inside a sentence', () => {
    expect(matchSpokenOption('I would say yes', yn)).toBe('Yes');
    expect(matchSpokenOption('immediate joiner please', ['Immediate', '15 days', '30 days'])).toBe('Immediate');
  });
  it('prefers the longest option the speech names', () => {
    expect(matchSpokenOption('5 years or more', ['5', '5 years or more'])).toBe('5 years or more');
  });
  it('takes "option 2" and "the second one"', () => {
    const o = ['Bachelor', 'Master', 'PhD'];
    expect(matchSpokenOption('option 2', o)).toBe('Master');
    expect(matchSpokenOption('the second one', o)).toBe('Master');
  });
  it('a word that partly names one option only', () => {
    expect(matchSpokenOption('remote', ['Remote only', 'On-site', 'Hybrid'])).toBe('Remote only');
  });
  it('null when nothing fits', () => {
    expect(matchSpokenOption('maybe later', yn)).toBeNull();
    expect(matchSpokenOption('', yn)).toBeNull();
  });
});

import { PhoneRelayService, REPEAT_RE, spokenNumber, wantsNumber } from './phone-relay.service';

describe('voice answers are read back and confirmed (2026-12-29 RockstarDevelopers incident)', () => {
  const q = { id: 'x1', applicationId: 'app1', company: 'Acme', title: 'Dev', question: 'In wie vielen Projekten hast du barrierefreie Oberflächen umgesetzt?', type: 'text', askedAt: new Date().toISOString() };
  const make = () => {
    const answered: (string | null)[] = [];
    const easyApply: any = { getState: () => ({ pendingQuestion: q }), answerQuestion: (_a: string, _q: string, ans: string | null) => { answered.push(ans); return { ok: true }; } };
    const alerts: any = { status: () => ({ active: [] }), ack: () => ({ cleared: 0 }) };
    const ai: any = { isLocal: () => false };
    return { svc: new PhoneRelayService(alerts, easyApply, ai), answered };
  };
  it('talk that is not a number never reaches the form', async () => {
    const { svc, answered } = make();
    expect((await svc.answer('q-x1', 'yes go ahead with it')).ok).toBe(false);
    expect((await svc.answer('q-x1', 'come again')).say).toMatch(/^The question is/);
    expect(answered).toEqual([]);
  });
  it('a number is read back and sent only after yes', async () => {
    const { svc, answered } = make();
    const r = await svc.answer('q-x1', 'about five projects');
    expect(r.ok).toBe(false);
    // expect(r.say).toMatch(/I heard: 5\. Say yes/);
    // 2026-12-30: spoken numbers are read back directly (no model guess) with the conversation wording.
    expect(r.say).toMatch(/understood your answer as: 5\. Say yes/);
    expect(answered).toEqual([]);
    expect((await svc.answer('q-x1', 'yes')).ok).toBe(true);
    expect(answered).toEqual(['5']);
  });
  it('no cancels the read-back', async () => {
    const { svc, answered } = make();
    await svc.answer('q-x1', '3');
    expect((await svc.answer('q-x1', 'no')).say).toMatch(/not sent/);
    expect(answered).toEqual([]);
  });
  it('helpers', () => {
    expect(wantsNumber('How many years of React experience do you have?')).toBe(true);
    expect(wantsNumber('Describe a project')).toBe(false);
    expect(spokenNumber('four point five')).toBe('4');
    expect(spokenNumber('4,5 years')).toBe('4.5');
    expect(REPEAT_RE.test('Come again.')).toBe(true);
    expect(REPEAT_RE.test('again yes')).toBe(false);
  });
});

describe('conversation through the local model', () => {
  const q = { id: 'x2', applicationId: 'app2', company: 'Acme', title: 'Dev', question: 'Are you willing to relocate?', type: 'radio', options: ['Yes', 'No'], askedAt: new Date().toISOString() };
  it('keeps talking until the model settles, then needs yes', async () => {
    const answered: (string | null)[] = [];
    const easyApply: any = { getState: () => ({ pendingQuestion: q }), answerQuestion: (_a: string, _q: string, ans: string | null) => { answered.push(ans); return { ok: true }; } };
    const replies = [{ action: 'reply', say: 'It asks if you would move to their city. Yes or no?' }, { action: 'propose', answer: 'no', say: 'No.' }];
    const prompts: string[] = [];
    const ai: any = { isLocal: () => true, completeJson: async (p: string) => { prompts.push(p); return replies.shift(); } };
    const svc = new PhoneRelayService({ status: () => ({ active: [] }), ack: () => ({}) } as any, easyApply, ai);
    expect((await svc.answer('q-x2', 'hmm what does that mean')).say).toMatch(/move to their city/);
    const r = await svc.answer('q-x2', 'no I want remote only, so no');
    expect(r.say).toMatch(/understood your answer as: No/);
    expect(prompts[1]).toMatch(/OWNER: hmm what does that mean[\s\S]*PHONE: It asks[\s\S]*OWNER: no I want remote/);
    expect(answered).toEqual([]);
    expect((await svc.answer('q-x2', 'yes')).ok).toBe(true);
    expect(answered).toEqual(['No']);
  });
});
