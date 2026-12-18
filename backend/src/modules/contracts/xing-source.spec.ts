import { fromXing, xingCandidates, xingFit, xingPosting } from './xing-source';

const post = (description: string, over: any = {}) => ({ title: 'AI Engineer, Remote (m/f/d)', description, hiringOrganization: { name: 'Acme' }, ...over });

describe('XING source', () => {
  it('picks postings by whole words in the address, recent ones only', () => {
    const loc = (slug: string, d = '2026-12-06T01:00:00+00:00') => `<url><loc>https://www.xing.com/jobs/${slug}</loc><lastmod>${d}</lastmod></url>`;
    const xml = [
      loc('hamburg-genai-developer-100-remote-158128593'),
      loc('vellmar-wohnbereichsleitung-148010253'),
      loc('berlin-full-stack-engineer-react-1', '2026-04-01T00:00:00+00:00'),
      loc('berlin-sap-full-stack-developer-2'),
      loc('berlin-ai-sales-manager-3'),
    ].join('');
    expect(xingCandidates(xml, new Date('2026-12-01')).map((c) => c.url)).toEqual(['https://www.xing.com/jobs/hamburg-genai-developer-100-remote-158128593']);
  });

  it('reads the JobPosting data', () => {
    expect(xingPosting('<script type="application/ld+json">{"@type":"Organization"}</script><script type="application/ld+json">{"@type":"JobPosting","title":"X"}</script>')?.title).toBe('X');
    expect(xingPosting('<html></html>')).toBeNull();
  });

  it('keeps only remote English roles that are not limited to Europe', () => {
    expect(xingFit(post('We are hiring and you can work from anywhere in the world with the team.'))).toMatchObject({ ok: true, worldwide: true });
    expect(xingFit(post('We build the platform for agents and you own the backend.'))).toMatchObject({ ok: true, worldwide: false });
    expect(xingFit(post('Remote-first. Our team works remotely across Europe, with regular off-sites for the team. We work remote in Europe.')).why).toBe('remote only within Europe');
    expect(xingFit(post('Remote type Hybrid (8 days/month) and the team is in the office.')).why).toBe('hybrid or on-site');
    expect(xingFit(post('You have fluent German and the team is great.')).why).toBe('needs German');
    expect(xingFit(post('Fluent in English, German is a plus. We work with the best.')).ok).toBe(true);
    expect(xingFit(post('Wir suchen dich für die Entwicklung mit der KI und wir freuen uns.')).why).toBe('written in German');
    expect(xingFit(post('We have offices worldwide and you join the team.', { title: 'AI Engineer' })).why).toBe('not work-from-home');
  });

  it('is not fooled by perks (real postings, 7 Dec 2026)', () => {
    const t = { title: 'Senior AI Engineer (m/f/d)' };
    expect(xingFit(post('You work with the team. Work abroad flexibly: Work from anywhere within the EU for up to 20 days. #LI-Hybrid', t)).ok).toBe(false); // Libra
    expect(xingFit(post('We offer Relocation support and the team. 100% remote work option during pregnancy and phased return', t)).ok).toBe(false); // Helsing
    expect(xingFit(post('Location: EU. We are the best. Remote-First Flexibility: Work from anywhere in the EU, with the option to meet.', t)).ok).toBe(false); // Makersite
    expect(xingFit(post('We have Modern offices and the Remote working (e.g. from home) for you.', t)).ok).toBe(false); // Swiss-AS
  });

  it('marks unclear ones so the owner asks first', () => {
    const d = fromXing('https://www.xing.com/jobs/berlin-ai-engineer-159', post('We build the platform for agents and you own the backend.'));
    expect(d).toMatchObject({ externalId: 'xing:159', source: 'xing', company: 'Acme', tier: 'B' });
  });
});
