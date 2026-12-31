import { fromArbeitnow, fromJobicy, fromRemoteOk, fromRemotive, regionOpenToIndia } from './remote-boards';

const now = Date.parse('2026-12-28T12:00:00Z');

describe('international feeds (owner rule: remote open to India, or visa sponsorship stated)', () => {
  it('reads region text conservatively', () => {
    expect(regionOpenToIndia('Worldwide')).toBe(true);
    expect(regionOpenToIndia('APAC')).toBe(true);
    expect(regionOpenToIndia('India')).toBe(true);
    expect(regionOpenToIndia('USA, Canada, USA timezones')).toBe(false);
    expect(regionOpenToIndia('UK Only')).toBe(false);
    expect(regionOpenToIndia('')).toBe(false);
  });

  it('Remotive: worldwide full-time engineer kept, US-only and senior titles dropped', () => {
    const base = { id: 1, url: 'https://remotive.com/x', company_name: 'Acme', job_type: 'full_time', publication_date: '2026-12-20T08:00:00', description: '<p>React and Node</p>' };
    expect(fromRemotive({ ...base, title: 'Full Stack Engineer', candidate_required_location: 'Worldwide' }, 14, now)).toMatchObject({ source: 'remotive', pay: 'Full Time', eligibility: 'Remote: Worldwide' });
    expect(fromRemotive({ ...base, title: 'Full Stack Engineer', candidate_required_location: 'USA' }, 14, now)).toBeNull();
    expect(fromRemotive({ ...base, title: 'Staff Software Engineer', candidate_required_location: 'Worldwide' }, 14, now)).toBeNull();
    expect(fromRemotive({ ...base, title: 'Payments Operations Specialist', candidate_required_location: 'Worldwide' }, 14, now)).toBeNull();
    expect(fromRemotive({ ...base, title: 'AI Engineer', candidate_required_location: 'Worldwide', publication_date: '2026-11-01T08:00:00' }, 14, now)).toBeNull();
  });

  it('RemoteOK: blank location is unknown and not kept', () => {
    const base = { id: '9', epoch: now / 1000 - 86400, company: 'Solvative', url: 'https://remoteok.com/x', salary_min: 40000, salary_max: 60000 };
    expect(fromRemoteOk({ ...base, position: 'AI/ML Engineer', location: 'Asia' }, 14, now)).toMatchObject({ externalId: 'remoteok:9', pay: 'Full Time, USD 40,000-60,000 per year' });
    expect(fromRemoteOk({ ...base, position: 'Full Stack Software Engineer', location: '' }, 14, now)).toBeNull();
    expect(fromRemoteOk({ ...base, position: 'Engineering Manager', location: 'Worldwide' }, 14, now)).toBeNull();
  });

  it('Jobicy: APAC kept, USA dropped', () => {
    const base = { id: 5, url: 'https://jobicy.com/jobs/5', companyName: 'Boulevard', jobType: ['Full-Time'], pubDate: '2026-12-25 10:00:00' };
    expect(fromJobicy({ ...base, jobTitle: 'Software Engineer', jobGeo: 'APAC' }, 14, now)).toMatchObject({ source: 'jobicy', eligibility: 'Remote: APAC' });
    expect(fromJobicy({ ...base, jobTitle: 'Software Engineer', jobGeo: 'USA' }, 14, now)).toBeNull();
  });

  it('Arbeitnow: on-site Berlin only with visa sponsorship stated; Germany-only remote dropped', () => {
    const base = { slug: 'a', company_name: 'Presales GmbH', url: 'https://www.arbeitnow.com/jobs/a', created_at: now / 1000 - 86400, job_types: ['full time'] };
    expect(fromArbeitnow({ ...base, title: 'AI Engineer (m/w/d)', location: 'Berlin', remote: false, description: '<p>We offer visa sponsorship and relocation support.</p>' }, 14, now)).toMatchObject({ eligibility: 'Berlin: visa sponsorship stated' });
    expect(fromArbeitnow({ ...base, title: 'AI Engineer (m/w/d)', location: 'Berlin', remote: false, description: '<p>Fluent German required.</p>' }, 14, now)).toBeNull();
    expect(fromArbeitnow({ ...base, title: 'Welding Engineer', location: 'Bordeaux', remote: false, description: '<p>We offer visa sponsorship.</p>' }, 14, now)).toBeNull();
    expect(fromArbeitnow({ ...base, title: 'Software Engineer', location: 'Germany', remote: true, description: '<p>Remote within Germany.</p>' }, 14, now)).toBeNull();
    expect(fromArbeitnow({ ...base, title: 'Software Engineer', location: 'Berlin', remote: false, description: '<p>Unfortunately we cannot offer visa sponsorship.</p>' }, 14, now)).toBeNull();
  });
});
