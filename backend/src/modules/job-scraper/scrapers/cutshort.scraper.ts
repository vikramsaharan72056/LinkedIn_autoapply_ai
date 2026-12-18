import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class CutshortScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    const title = await page
      .locator('h1, [class*="job-title"], [class*="jobTitle"]')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const company = await page
      .locator('[class*="company-name"], [class*="companyName"]')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const location = await page
      .locator('[class*="location"], [class*="city"]')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const salaryRaw = await page
      .locator('[class*="salary"], [class*="ctc"], [class*="compensation"]')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const jdText = await page
      .locator(
        '[class*="job-description"], [class*="jobDescription"], [class*="description-text"]',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    // Cutshort often lists skills as tags — include them for better tech stack extraction
    const skillTags = await page
      .locator(
        '[class*="skill-tag"], [class*="skillTag"], [class*="skill-chip"]',
      )
      .allTextContents()
      .catch(() => [] as string[]);

    return {
      title,
      company,
      location,
      salaryRaw,
      isRemote: this.isRemoteJob(location + ' ' + jdText),
      jdText,
      applyUrl: url,
      techStack: this.extractTechKeywords(jdText + ' ' + skillTags.join(' ')),
    };
  }
}
