import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class LinkedInScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Try to expand "Show more" button for full JD
    try {
      await page.click(
        'button[aria-label="Show more,visually expands previously read content"]',
        { timeout: 3000 },
      );
    } catch {}

    try {
      await page.click('.show-more-less-html__button', { timeout: 3000 });
    } catch {}

    await page.waitForTimeout(1500);

    const title = await page
      .locator(
        'h1.t-24, h1.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const company = await page
      .locator(
        '.jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const location = await page
      .locator(
        '.jobs-unified-top-card__bullet, .job-details-jobs-unified-top-card__primary-description-container',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const salaryRaw = await page
      .locator(
        '.jobs-unified-top-card__job-insight--highlight, .compensation__salary',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const jdText = await page
      .locator(
        '.jobs-description__content, .jobs-description-content, #job-details',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const applyUrl = url;

    return {
      title,
      company,
      location,
      salaryRaw,
      isRemote: this.isRemoteJob(location + ' ' + jdText),
      jdText,
      applyUrl,
      techStack: this.extractTechKeywords(jdText),
    };
  }
}
