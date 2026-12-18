import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class WellfoundScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);

    const title = await page
      .locator('h1, [class*="JobListing_title"], [class*="title"]')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const company = await page
      .locator(
        '[class*="company-name"], [class*="CompanyName"], [data-test="company-name"]',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const location = await page
      .locator('[class*="location"], [data-test="location"]')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const salaryRaw = await page
      .locator(
        '[class*="salary"], [class*="compensation"], [data-test="salary"]',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const jdText = await page
      .locator(
        '[class*="job-description"], [class*="description"] .prose, [data-test="job-description"]',
      )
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
