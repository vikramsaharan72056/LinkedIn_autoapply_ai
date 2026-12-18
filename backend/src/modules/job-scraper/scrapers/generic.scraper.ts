import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class GenericScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    // Try common patterns across many job boards
    const titleSelectors = [
      'h1[class*="title"]',
      'h1[class*="job"]',
      'h1[class*="position"]',
      '.job-title',
      '.position-title',
      'h1',
    ];

    const companySelectors = [
      '[class*="company"] a',
      '[class*="employer"]',
      '.company-name',
      '[class*="org-name"]',
    ];

    const jdSelectors = [
      '[class*="job-description"]',
      '[class*="description"]',
      '[class*="jd"]',
      '[id*="job-detail"]',
      '.content',
      'main article',
    ];

    let title = '';
    for (const sel of titleSelectors) {
      title = await page
        .locator(sel)
        .first()
        .textContent()
        .catch(() => '')
        .then((t) => t?.trim() ?? '');
      if (title) break;
    }

    let company = '';
    for (const sel of companySelectors) {
      company = await page
        .locator(sel)
        .first()
        .textContent()
        .catch(() => '')
        .then((t) => t?.trim() ?? '');
      if (company) break;
    }

    let jdText = '';
    for (const sel of jdSelectors) {
      jdText = await page
        .locator(sel)
        .first()
        .textContent()
        .catch(() => '')
        .then((t) => t?.trim() ?? '');
      if (jdText.length > 100) break;
    }

    // Fallback: get all body text
    if (!jdText) {
      jdText = await page
        .locator('body')
        .textContent()
        .catch(() => '')
        .then((t) => t?.trim() ?? '');
    }

    return {
      title,
      company,
      location: '',
      salaryRaw: '',
      isRemote: this.isRemoteJob(jdText),
      jdText: jdText.substring(0, 10000), // Cap at 10k chars
      applyUrl: url,
      techStack: this.extractTechKeywords(jdText),
    };
  }
}
