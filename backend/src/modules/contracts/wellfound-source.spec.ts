import { fromWellfound, wellfoundDetailFromHtml, wellfoundEligibility, wellfoundKeep, wellfoundListings } from './wellfound-source';

const now = Date.parse('2026-12-29T03:00:00Z');
const job = (o: any) => ({ id: '1', slug: 'x', title: 'Full Stack Engineer', jobType: 'full-time', remote: true, acceptedRemoteLocationNames: [], locationNames: [], liveStartAt: now / 1000 - 5 * 86400, compensation: '₹20L – ₹30L', ...o });

describe('Wellfound reader (open to India only)', () => {
  it('eligibility: remote accepting India, or the role sits in India; US-only and unknown dropped', () => {
    expect(wellfoundEligibility(job({ acceptedRemoteLocationNames: ['India'] }))).toBe('Remote: accepts India');
    expect(wellfoundEligibility(job({ remote: false, locationNames: ['Delhi', 'Gurugram'] }))).toBe('Delhi / Gurugram (India)');
    expect(wellfoundEligibility(job({ acceptedRemoteLocationNames: ['United States'] }))).toBeNull();
    expect(wellfoundEligibility(job({ acceptedRemoteLocationNames: [] }))).toBeNull();
    expect(wellfoundEligibility(job({ remote: false, locationNames: ['San Francisco'] }))).toBeNull();
  });

  it('keep: full-time software titles, not lead/manager, recent', () => {
    expect(wellfoundKeep(job({ acceptedRemoteLocationNames: ['India'] }), 30, now)).toBe(true);
    expect(wellfoundKeep(job({ acceptedRemoteLocationNames: ['India'], jobType: 'internship' }), 30, now)).toBe(false);
    expect(wellfoundKeep(job({ acceptedRemoteLocationNames: ['India'], title: 'Java Trainer' }), 30, now)).toBe(false);
    expect(wellfoundKeep(job({ acceptedRemoteLocationNames: ['India'], title: 'Engineering Manager' }), 30, now)).toBe(false);
    expect(wellfoundKeep(job({ acceptedRemoteLocationNames: ['India'], liveStartAt: now / 1000 - 90 * 86400 }), 30, now)).toBe(false);
  });

  it('flattens promoted and plain results', () => {
    const body = { data: { talent: { jobSearchResults: { startups: { edges: [{ node: { promotedStartup: { name: 'A', highlightedJobListings: [job({ id: '7' })] } } }, { node: { name: 'B', highlightedJobListings: [job({ id: '8' })] } }] } } } } };
    expect(wellfoundListings(body).map((x) => `${x.startup.name}:${x.job.id}`)).toEqual(['A:7', 'B:8']);
  });

  it('reads the job page data and builds the lead (years go into the text for the experience cap)', () => {
    const state = { data: { 'JobListing:9': { __typename: 'JobListing', id: '9', description: 'Build React and Node.js features.', yearsExperienceMin: 6, skills: [{ __ref: 'Tag:1' }] }, 'Tag:1': { displayName: 'React' } } };
    const html = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { apolloState: state } } })}</script></html>`;
    const d = wellfoundDetailFromHtml(html, '9');
    expect(d).toMatchObject({ yearsExperienceMin: 6 });
    const lead = fromWellfound({ name: 'Acme' }, job({ id: '9', slug: 'fs', acceptedRemoteLocationNames: ['India'] }), d);
    expect(lead).toMatchObject({ externalId: 'wellfound:9', url: 'https://wellfound.com/jobs/9-fs', company: 'Acme', pay: 'Full Time, ₹20L – ₹30L', eligibility: 'Remote: accepts India' });
    expect(lead.description).toContain('Requires 6+ years of experience.');
    expect(lead.description).toContain('Skills: React.');
  });
});
