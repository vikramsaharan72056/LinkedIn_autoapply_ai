import { abroadProblem, isAbroad, needsVisaForJob, offersVisaSponsorship } from './remote-abroad';

describe('outside India only work-from-home (owner rule 2026-12-07)', () => {
  it('recognises foreign places and leaves Indian or unknown ones alone', () => {
    for (const p of ['London Area, United Kingdom', 'Houston, TX', 'Poznań, Wielkopolskie, Poland', 'Berlin', 'Toronto, ON', 'Greater Kuala Lumpur']) expect(isAbroad(p)).toBe(true);
    for (const p of ['Bengaluru (On-site)', 'Greater Delhi Area', 'Kanayannur (On-site)', 'Hyderabad, Telangana, India', 'India (Remote)', 'Indiranagar', '']) expect(isAbroad(p)).toBe(false);
  });
  it('drops on-site and hybrid jobs abroad, keeps remote ones', () => {
    expect(abroadProblem({ location: 'Dubai, United Arab Emirates', title: 'AI Engineer', jdText: 'Join our office.' })).toMatch(/not work-from-home/);
    expect(abroadProblem({ location: 'Berlin, Germany (Hybrid)', title: 'AI Engineer', jdText: 'We are a remote-first company' })).toMatch(/not work-from-home/);
    // Before 2026-12-29 any remote job abroad passed; now it must show it is open to someone in India:
    // expect(abroadProblem({ location: 'Poland', title: 'AI Engineer', isRemote: true })).toBeNull();
    expect(abroadProblem({ location: 'Poland', title: 'AI Engineer', isRemote: true })).toMatch(/open to someone in India/);
    expect(abroadProblem({ location: 'Poland', title: 'AI Engineer', isRemote: true, jdText: 'Fully remote, work from anywhere.' })).toBeNull();
    // expect(abroadProblem({ location: 'United States', title: 'Full Stack Engineer', jdText: 'This is a fully remote role.' })).toBeNull();
    expect(abroadProblem({ location: 'United States', title: 'Full Stack Engineer', jdText: 'This is a fully remote role open to candidates worldwide.' })).toBeNull();
  });
  it('never touches Indian on-site jobs', () => {
    expect(abroadProblem({ location: 'Pune City (On-site)', title: 'Full Stack Developer', jdText: 'Work from office' })).toBeNull();
  });
  it('keeps on-site jobs abroad that sponsor the visa (owner rule 2026-12-28)', () => {
    const sponsored = [
      'Visa sponsorship is available for the right candidate.',
      'We will sponsor your work visa and help you relocate.',
      'We offer visa sponsorship and a relocation package.',
      'Benefits: relocation and visa support, 30 days holiday.',
      'Sponsorship: Yes',
      'We provide EU Blue Card support for international hires.',
    ];
    for (const jd of sponsored) {
      expect(offersVisaSponsorship(jd)).toBe(true);
      expect(abroadProblem({ location: 'Berlin, Germany (On-site)', title: 'AI Engineer', jdText: jd })).toBeNull();
    }
  });
  it('still drops on-site jobs abroad that only mention relocation or refuse sponsorship', () => {
    const notSponsored = [
      'We offer a relocation bonus.',
      'Unfortunately we are unable to offer visa sponsorship.',
      'Visa sponsorship is not available for this role.',
      'Candidates must already have the right to work in the UK. We do not sponsor visas.',
      'You must hold a valid work permit for Germany.',
      'Join our office in Amsterdam.',
    ];
    for (const jd of notSponsored) {
      expect(offersVisaSponsorship(jd)).toBe(false);
      expect(abroadProblem({ location: 'London, United Kingdom (On-site)', title: 'AI Engineer', jdText: jd })).toMatch(/no visa sponsorship/);
    }
  });
  it('knows when a job needs a visa from the owner', () => {
    expect(needsVisaForJob({ location: 'Berlin, Germany (On-site)', jdText: 'Visa sponsorship is available.' })).toBe(true);
    expect(needsVisaForJob({ location: 'Berlin, Germany', isRemote: true, jdText: 'Visa sponsorship is available.' })).toBe(false);
    expect(needsVisaForJob({ location: 'Bengaluru (On-site)', jdText: 'Visa sponsorship is available.' })).toBe(false);
    expect(needsVisaForJob({ location: 'London, United Kingdom', jdText: 'We do not sponsor visas.' })).toBe(false);
  });
});

describe('remote locked to another country / German work (2026-12-29 RockstarDevelopers)', () => {
  const { abroadProblem } = require('./remote-abroad');
  it('remote from inside Germany is not open to India', () => {
    expect(abroadProblem({ location: 'Frankfurt am Main, Germany', isRemote: true, jdText: 'Du arbeitest remote aus Deutschland, vor Ort bist du nur bei einzelnen Terminen.' })).toMatch(/living in that country/);
  });
  it('German as the project language', () => {
    expect(abroadProblem({ location: 'Berlin, Germany', isRemote: true, jdText: 'Das Team arbeitet nach Scrum, Projektsprache und Dokumentation sind Deutsch.' })).toMatch(/needs German/);
  });
  it('US-only remote', () => {
    expect(abroadProblem({ location: 'United States', isRemote: true, jdText: 'This is a fully remote role. Candidates must reside in the US.' })).toMatch(/living in that country/);
  });
  it('worldwide remote still passes', () => {
    expect(abroadProblem({ location: 'Berlin, Germany', isRemote: true, jdText: 'Fully remote, work from anywhere. English is our working language.' })).toBeNull();
  });
});

describe('remote abroad must be open to India (2026-12-29 Apiux, Anakine, Jobgether)', () => {
  const { abroadProblem, foreignLanguage } = require('./remote-abroad');
  const en = 'We are a product team building AI tools. You will work with our engineers on the platform and you will own features end to end. The role needs experience with Python and the team works in English. ';
  it('Spanish posting', () => {
    const jd = '¡Buscamos Analista Programador/a Python para unirte a nuestro equipo en remoto! Ofrecemos trabajo 100% remoto desde España. Experiencia con Python, conocimientos de desarrollo, para nuestra empresa con un equipo joven y con experiencia en desarrollo para clientes, con proyectos de desarrollo.';
    expect(foreignLanguage(jd)).toBe('Spanish');
    expect(abroadProblem({ location: 'Spain (Remote)', isRemote: true, jdText: jd })).toMatch(/Spanish/);
  });
  it('English remote in Germany with no sign of India', () => {
    expect(abroadProblem({ location: 'Germany (Remote)', isRemote: true, jdText: en + 'Senior Solutions Consultant based in Germany.' })).toMatch(/living in that country|open to someone in India/);
    expect(abroadProblem({ location: 'Cologne (Remote)', isRemote: true, jdText: en + 'Fully remote.' })).toMatch(/open to someone in India/);
  });
  it('worldwide or APAC remote passes', () => {
    expect(abroadProblem({ location: 'Germany (Remote)', isRemote: true, jdText: en + 'Fully remote, hire from anywhere in the world.' })).toBeNull();
    expect(abroadProblem({ location: 'Remote - Anywhere (EMEA / APAC)', isRemote: true, jdText: en })).toBeNull();
  });
  it('English posting is not foreign', () => {
    expect(foreignLanguage(en.repeat(3))).toBeNull();
  });
});

describe('sponsorship negated after the noun; anywhere in a region (2026-12-29 Jobgether, Redcare)', () => {
  const { abroadProblem, offersVisaSponsorship } = require('./remote-abroad');
  it('"not available" is not an offer', () => {
    expect(offersVisaSponsorship('Applicants must be legally authorized to work in Germany. Visa sponsorship and relocation assistance are not available.')).toBe(false);
    expect(offersVisaSponsorship('Visa sponsorship is available for this role.')).toBe(true);
  });
  it('anywhere in the EU is not open to India', () => {
    expect(abroadProblem({ location: 'Cologne (Remote)', isRemote: true, jdText: 'We are a team. You work with us and our engineers on the platform. Work for up to 20 days a year anywhere in the EU.' })).toMatch(/open to someone in India/);
  });
});
