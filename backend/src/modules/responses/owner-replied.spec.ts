import { answeredByOwner } from './owner-replied';

describe('answeredByOwner', () => {
  const open = [
    { id: 'lbm', fromAddress: 'Alex@ExampleAgency.com', messageId: '<a@x>', receivedAt: new Date('2026-12-22T10:00:00Z') },
    { id: 'micro1', fromAddress: 'connect@rampwork.dev', messageId: '<b@x>', receivedAt: new Date('2026-12-29T10:00:00Z') },
  ];

  it('closes an email the owner answered later (Local Business Marketing, replied 24 Dec)', () => {
    const sent = [{ to: ['alex@exampleagency.com'], date: new Date('2026-12-24T09:00:00Z') }];
    expect(answeredByOwner(open, sent)).toEqual(['lbm']);
  });

  it('matches a reply by In-Reply-To even when the address differs', () => {
    const sent = [{ to: ['hr@other.com'], inReplyTo: '<B@x>', date: new Date('2026-12-30T09:00:00Z') }];
    expect(answeredByOwner(open, sent)).toEqual(['micro1']);
  });

  it('keeps an email that arrived after the owner wrote', () => {
    const sent = [{ to: ['connect@rampwork.dev'], date: new Date('2026-12-28T09:00:00Z') }];
    expect(answeredByOwner(open, sent)).toEqual([]);
  });
});
