import { bestMatch, fixOcrTitle, heuristicParse, jobSignals, linkedinJobIdFrom, looksLikeJob, matchScore, platformOf, searchUrl } from './screenshot-parse';

const MOBILE = `10:42 ⏰ Vo LTE 4G 87%
<
Cardboard
Founding Backend Engineer
Bengaluru, Karnataka, India · 3 days ago · 41 applicants
Full-time
Easy Apply
Save`;

describe('screenshot parse (owner share, 2026-12-28)', () => {
  it('reads title, company and location from a LinkedIn mobile job page', () => {
    const j = heuristicParse(MOBILE);
    expect(j.platform).toBe('linkedin');
    expect(j.title).toBe('Founding Backend Engineer');
    expect(j.company).toBe('Cardboard');
    expect(j.location).toBe('Bengaluru, Karnataka, India');
  });
  it('copes with real Tesseract output ("·" read as "-", "AI" read as "Al")', () => {
    // Tesseract 5 on a rendered LinkedIn-style phone page, 2026-12-28.
    const ocr = `9:41 « Search jobs

Swiggy

Manager - Applied Al

Bengaluru, Karnataka, India - 2 weeks ago - 10 applicants
Hybrid ~~ Full-time ~~ Mid-Senior level

About the job`;
    const j = heuristicParse(ocr);
    expect(j.title).toBe('Manager - Applied AI');
    expect(j.company).toBe('Swiggy');
    expect(j.location).toBe('Bengaluru, Karnataka, India');
    expect(fixOcrTitle('GenAl Engineer, Al/ML')).toBe('GenAI Engineer, AI/ML');
  });
  it('tells a job posting from other screenshots', () => {
    expect(looksLikeJob(MOBILE, null)).toBe(true);
    expect(looksLikeJob(MOBILE, false)).toBe(false); // the model says no and only 4 signs show
    const chat = `Mom
Dinner at 8? Bring the remote please
Seen 9:14 pm`;
    expect(jobSignals(chat)).toBeLessThanOrEqual(1);
    expect(looksLikeJob(chat, null)).toBe(false);
    expect(looksLikeJob(chat, true)).toBe(false);
    const receipt = `Payment successful
₹ 349.00 paid to Swiggy
UPI ref 4412`;
    expect(looksLikeJob(receipt, null)).toBe(false);
    expect(looksLikeJob('see https://www.linkedin.com/jobs/view/4503611032/', false)).toBe(true);
  });
  it('finds a LinkedIn job id in a shared link', () => {
    expect(linkedinJobIdFrom('see https://www.linkedin.com/jobs/view/4503611032/?trk=x')).toBe('4503611032');
    expect(linkedinJobIdFrom('https://www.linkedin.com/jobs/view/founding-engineer-at-acme-4401234567')).toBe('4401234567');
    expect(linkedinJobIdFrom('https://www.linkedin.com/jobs/search/?currentJobId=4412345678')).toBe('4412345678');
    expect(linkedinJobIdFrom('no link here')).toBeNull();
  });
  it('names the site', () => {
    expect(platformOf('Apply on hirist.tech')).toBe('hirist');
    expect(platformOf('naukri.com Apply')).toBe('naukri');
    expect(platformOf('random text')).toBe('unknown');
  });
  it('matches the right card and refuses another company', () => {
    const want = { platform: 'linkedin' as const, title: 'Founding Backend Engineer', company: 'Cardboard', location: 'Bengaluru, Karnataka, India', linkedinJobId: null };
    const cards = [
      { linkedinJobId: '1', title: 'Founding Backend Engineer', company: 'Other Startup', location: 'Bengaluru' },
      { linkedinJobId: '2', title: 'Backend Engineer (Founding)', company: 'Cardboard', location: 'Bengaluru, Karnataka, India (On-site)' },
      { linkedinJobId: '3', title: 'Frontend Engineer', company: 'Cardboard', location: 'Bengaluru' },
    ];
    expect(matchScore(want, cards[0])).toBe(0);
    expect(matchScore(want, cards[2])).toBe(0);
    const best = bestMatch(want, cards);
    expect(best?.card.linkedinJobId).toBe('2');
    expect(best?.tie).toEqual([]);
  });
  it('builds a search url with the city only', () => {
    const u = searchUrl({ platform: 'linkedin', title: 'AI Engineer', company: 'Acme', location: 'Pune, Maharashtra, India (Hybrid)', linkedinJobId: null });
    expect(u).toContain('keywords=AI+Engineer+Acme');
    expect(u).toContain('location=Pune');
  });
});

// Owner rule 2026-12-28: the IndiaNIC mix-up must never happen again.
import { companyMatches, contactEmails, isFeedPost } from './screenshot-parse';
describe('company matching and feed posts (IndiaNIC mix-up)', () => {
  it('never treats a shared generic word as the same company', () => {
    expect(companyMatches('UnoAl Infotech', 'IndiaNIC Infotech Limited')).toBe(false);
    expect(companyMatches('Immersive Infotech', 'IndiaNIC Infotech')).toBe(false);
    expect(companyMatches('Infotech', 'IndiaNIC Infotech')).toBe(false);
    expect(companyMatches('Acme Solutions', 'Zeta Solutions Pvt Ltd')).toBe(false);
  });
  it('still matches the same company written differently', () => {
    expect(companyMatches('Swiggy', 'Swiggy')).toBe(true);
    expect(companyMatches('IndiaNIC Infotech', 'IndiaNIC Infotech Limited')).toBe(true);
    expect(companyMatches('Immersive Infotech', 'Immersive Infotech Pvt. Ltd.')).toBe(true);
  });
  it('scores 0 for a lookalike job at another company', () => {
    const want = { platform: 'linkedin' as const, title: 'React js Developer (3+ Years Experience)', company: 'UnoAl Infotech', location: '', linkedinJobId: null };
    expect(matchScore(want as any, { title: 'IndiaNIC - React.js Developer', company: 'IndiaNIC Infotech Limited', location: 'Ahmedabad' } as any)).toBe(0);
  });
  it('recognises a feed post and its email', () => {
    const ocr = `28 Amit Kumar and RAHUL SHARMA like this\nAnita Rao - Follow\n8h - 10K+ Linkedin Followers | MERN Stack Developer\nWe're Hiring: React js Developer (3+ Years Experience)\nInterested candidates can share their updated resumes: hr@example-infotech.com`;
    expect(isFeedPost(ocr)).toBe(true);
    expect(contactEmails(ocr)).toEqual(['hr@example-infotech.com']);
  });
  it('does not call a job page a feed post', () => {
    expect(isFeedPost('Swiggy\nManager - Applied AI\nBengaluru - 2 weeks ago - 10 applicants\nEasy Apply Save\nAbout the job')).toBe(false);
  });
});

