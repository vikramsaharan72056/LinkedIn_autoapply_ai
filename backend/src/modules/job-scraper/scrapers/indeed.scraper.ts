import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class IndeedScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    const title = await page
      .locator(
        'h1.jobsearch-JobInfoHeader-title, [data-testid="jobsearch-JobInfoHeader-title"]',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const company = await page
      .locator(
        '[data-testid="inlineHeader-companyName"] a, .jobsearch-InlineCompanyRating a',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const location = await page
      .locator(
        '[data-testid="job-location"], .jobsearch-JobInfoHeader-subtitle div:last-child',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const salaryRaw = await page
      .locator(
        '[id="salaryInfoAndJobType"] span, .jobsearch-JobMetadataHeader-item',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const jdText = await page
      .locator('#jobDescriptionText, .jobsearch-jobDescriptionText')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    return {
      title,
      company,
      location,
      salaryRaw,
      isRemote: this.isRemoteJob(location + ' ' + jdText),
      jdText,
      applyUrl: url,
      techStack: this.extractTechKeywords(jdText),
    };
  }
}
