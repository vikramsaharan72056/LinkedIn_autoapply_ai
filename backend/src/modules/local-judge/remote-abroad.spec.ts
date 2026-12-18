import { abroadProblem, isAbroad } from './remote-abroad';

describe('outside India only work-from-home (owner rule 2026-12-07)', () => {
  it('recognises foreign places and leaves Indian or unknown ones alone', () => {
    for (const p of ['London Area, United Kingdom', 'Houston, TX', 'Poznań, Wielkopolskie, Poland', 'Berlin', 'Toronto, ON', 'Greater Kuala Lumpur']) expect(isAbroad(p)).toBe(true);
    for (const p of ['Bengaluru (On-site)', 'Greater Delhi Area', 'Kanayannur (On-site)', 'Hyderabad, Telangana, India', 'India (Remote)', 'Indiranagar', '']) expect(isAbroad(p)).toBe(false);
  });
  it('drops on-site and hybrid jobs abroad, keeps remote ones', () => {
    expect(abroadProblem({ location: 'Dubai, United Arab Emirates', title: 'AI Engineer', jdText: 'Join our office.' })).toMatch(/not work-from-home/);
    expect(abroadProblem({ location: 'Berlin, Germany (Hybrid)', title: 'AI Engineer', jdText: 'We are a remote-first company' })).toMatch(/not work-from-home/);
    expect(abroadProblem({ location: 'Poland', title: 'AI Engineer', isRemote: true })).toBeNull();
    expect(abroadProblem({ location: 'United States', title: 'Full Stack Engineer', jdText: 'This is a fully remote role.' })).toBeNull();
  });
  it('never touches Indian on-site jobs', () => {
    expect(abroadProblem({ location: 'Pune City (On-site)', title: 'Full Stack Developer', jdText: 'Work from office' })).toBeNull();
  });
});
