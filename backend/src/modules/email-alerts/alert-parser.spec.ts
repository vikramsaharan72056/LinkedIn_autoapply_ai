import { parseAlertHtml, normalizeLinkedInUrl, unwrapTrackingUrl, isAlertSender } from './alert-parser';

const sample = `
<html><body>
<h1>Full Stack Developer: 12 new jobs in India</h1>
<a href="https://www.linkedin.com/comm/jobs/view/4466447278/?trackingId=abc&amp;refId=xyz&amp;trk=eml-email_job_alert">Backend Developer (Remote)</a>
<!--[if (gte mso 9)|(IE)]><table><tr><td><![endif]--><p style="x">Quik Hire Staffing &middot; India</p><td st
<a href="https://www.linkedin.com/comm/jobs/view/4474145845?trk=eml">Sr Full Stack Developer</a>
<a href="https://www.linkedin.com/comm/jobs/search?keywords=full%20stack%20developer&amp;location=India&amp;f_AL=true&amp;savedSearchId=123&amp;trk=eml-email_job_alert_see_all&amp;lipi=urn">See all jobs</a>
<a href="https://www.linkedin.com/e/v2?e=tok&t=plh&url=https%3A%2F%2Fwww.linkedin.com%2Fcomm%2Fjobs%2Fview%2F4400000001%2F%3Ftrk%3Dx">Node.js Engineer</a>
</body></html>`;

describe('alert-parser', () => {
  it('extracts job ids, titles and the see-all link', () => {
    const r = parseAlertHtml(sample);
    expect(r.jobIds).toEqual(expect.arrayContaining(['4466447278', '4474145845', '4400000001']));
    expect(r.titles['4466447278']).toBe('Backend Developer (Remote)');
    expect(r.meta['4466447278']).toEqual({ company: 'Quik Hire Staffing', location: 'India' });
    expect(r.seeAllUrls[0]).toBe('https://www.linkedin.com/jobs/search?keywords=full+stack+developer&location=India&f_AL=true&savedSearchId=123');
  });

  it('normalises comm links and strips tracking params', () => {
    expect(normalizeLinkedInUrl('https://www.linkedin.com/comm/jobs/search?keywords=react&trk=eml&lipi=1')).toBe('https://www.linkedin.com/jobs/search?keywords=react');
  });

  it('unwraps redirect wrappers', () => {
    expect(unwrapTrackingUrl('https://www.linkedin.com/e/v2?e=a&url=https%3A%2F%2Fwww.linkedin.com%2Fjobs%2Fview%2F1%2F')).toBe('https://www.linkedin.com/jobs/view/1/');
  });

  it('matches alert senders', () => {
    expect(isAlertSender('LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', ['jobalerts-noreply@linkedin.com'])).toBe(true);
    expect(isAlertSender('Someone <x@example.com>', ['jobalerts-noreply@linkedin.com'])).toBe(false);
  });
});
