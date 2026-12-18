jest.mock('./whatsapp.service', () => ({ WhatsAppService: class {} }));
jest.mock('../hirist-judge/hirist-judge.service', () => ({ HiristJudgeService: class {} }));

import { WhatsAppJobsService } from './whatsapp-jobs.service';
import { WhatsAppMessage } from './whatsapp.service';

const svc: any = new WhatsAppJobsService(
  { chatName: () => 'AplyNow Remote [SDE 4-7]' } as any,
  { judge: (title: string, text: string) => ({ inScope: /node|react|python/i.test(`${title} ${text}`), score: 70, families: [], matched: [], titleHit: false, summary: 'test' }) } as any,
  {} as any,
  {} as any,
);

const msg = (text: string): WhatsAppMessage => ({
  id: 'm1',
  chatJid: 'g@g.us',
  sender: 'Admin',
  fromMe: false,
  at: 1761900000,
  text,
  hiring: [],
  links: text.match(/https?:\/\/[^\s<>"')]+/gi) || [],
});

describe('WhatsAppJobsService post parsing', () => {
  it('reads a labelled post', () => {
    const m = msg('*Company:* Acme Labs\n*Role:* Senior Backend Engineer (Node.js)\n*Experience:* 4-7 years\n*Location:* Remote (India)\nApply: https://jobs.lever.co/acme/123');
    expect(svc.isJobPost(m)).toBe(true);
    const l = svc.parse(m);
    expect(l.company).toBe('Acme Labs');
    expect(l.title).toBe('Senior Backend Engineer (Node.js)');
    expect(l.experience).toMatch(/^4-7 years/);
    expect(l.location).toBe('Remote (India)');
    expect(l.links).toEqual(['https://jobs.lever.co/acme/123']);
    expect(l.inScope).toBe(true);
  });

  it('reads a free-text post and LinkedIn job ids', () => {
    const m = msg('Razorpay is hiring SDE 2 - Full Stack (React, Python), 4+ years, remote.\nhttps://www.linkedin.com/jobs/view/sde-2-at-razorpay-4123456789/?trk=x\nhttps://www.linkedin.com/jobs/collections/recommended/?currentJobId=4000000001');
    expect(svc.isJobPost(m)).toBe(true);
    const l = svc.parse(m);
    expect(l.linkedinJobIds).toEqual(['4123456789', '4000000001']);
    expect(l.title).toMatch(/SDE 2/);
  });

  it('skips chatter', () => {
    expect(svc.isJobPost(msg('Thanks everyone, got the offer!'))).toBe(false);
    expect(svc.isJobPost(msg('[image]'))).toBe(false);
    expect(svc.isJobPost(msg('Can someone refer me to a developer role at Google please, I have 5 years'))).toBe(true);
  });
});
