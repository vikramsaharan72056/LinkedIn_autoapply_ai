import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class NaukriScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    const title = await page
      .locator('h1.jd-header-title, .styles_jd-header-title__rZwM1')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const company = await page
      .locator('.jd-header-comp-name a, .styles_jd-header-comp-name__MvqAI')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const location = await page
      .locator('.location, .styles_jhc__loc__W_pVs')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const salaryRaw = await page
      .locator('.salary-container span, .styles_jhc__salary__jdfEC')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const jdText = await page
      .locator('.job-desc, .styles_job-desc-container__txpYf, #job_jd')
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
