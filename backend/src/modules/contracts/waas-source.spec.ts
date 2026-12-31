import { fromWaas, waasEligibility, waasKeep } from './waas-source';

const now = Date.parse('2026-12-29T03:00:00Z');
const hit = (o: any) => ({ id: 1, title: 'Full Stack Engineer', job_type: 'fulltime', remote: 'no', us_visa_required: 'yes', locations_for_search: ['US', 'CA, US', 'San Francisco, CA, US'], min_experience: 3, created_at: '2026-12-20T10:00:00Z', company_name: 'Acme', description: 'React and Node.js', ...o });

describe('Work at a Startup reader (owner rules)', () => {
  it('India any city; remote without US papers; abroad only with sponsorship', () => {
    expect(waasEligibility(hit({ locations_for_search: ['IN', 'HR, IN', 'Gurugram, HR, IN'] }))).toBe('Gurugram (India)');
    expect(waasEligibility(hit({ remote: 'only', us_visa_required: 'none', locations_for_search: [] }))).toBe('Remote: US work papers not required');
    expect(waasEligibility(hit({ us_visa_required: 'possible' }))).toBe('On-site San Francisco, CA, US: visa sponsorship offered');
    expect(waasEligibility(hit({}))).toBeNull();
    expect(waasEligibility(hit({ remote: 'yes', us_visa_required: 'yes' }))).toBeNull();
  });

  it('keeps full-time software roles under the years cap, recent', () => {
    const india = { locations_for_search: ['IN', 'KA, IN', 'Bengaluru, KA, IN'] };
    expect(waasKeep(hit(india), 30, 5, now)).toBe(true);
    expect(waasKeep(hit({ ...india, min_experience: 6 }), 30, 5, now)).toBe(false);
    expect(waasKeep(hit({ ...india, title: 'Staff Engineer - Backend' }), 30, 5, now)).toBe(false);
    expect(waasKeep(hit({ ...india, title: 'SEO Engineer' }), 30, 5, now)).toBe(false);
    expect(waasKeep(hit({ ...india, title: 'Member of Technical Staff, Cekura (Bangalore, In-Person)' }), 30, 5, now)).toBe(true);
    expect(waasKeep(hit({ ...india, title: 'SDE3 Backend' }), 30, 5, now)).toBe(false);
    expect(waasKeep(hit({ ...india, title: 'SDE 2 Backend' }), 30, 5, now)).toBe(true);
    expect(waasKeep(hit({ ...india, job_type: 'intern' }), 30, 5, now)).toBe(false);
    expect(waasKeep(hit({ ...india, created_at: '2026-10-01T00:00:00Z' }), 30, 5, now)).toBe(false);
  });

  it('builds the lead with the job link and years in the text', () => {
    const d = fromWaas(hit({ id: 77, locations_for_search: ['IN', 'KA, IN', 'Bengaluru, KA, IN'], skills: ['React'] }));
    expect(d).toMatchObject({ externalId: 'waas:77', url: 'https://www.workatastartup.com/jobs/77', company: 'Acme', eligibility: 'Bengaluru (India)' });
    expect(d.description).toContain('Requires 3+ years of experience.');
  });
});
