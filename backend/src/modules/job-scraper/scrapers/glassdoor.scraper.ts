import { Page } from 'playwright';
import { BaseScraper, ScrapedJob } from './base.scraper';

export class GlassdoorScraper extends BaseScraper {
  async scrape(page: Page, url: string): Promise<ScrapedJob> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);

    // Glassdoor sometimes shows a modal — try to dismiss it
    await page
      .locator('[alt="Close"], button[data-test="modal-close-btn"]')
      .first()
      .click({ timeout: 3000 })
      .catch(() => {});

    const title = await page
      .locator('[data-test="job-title"], .JobDetails_jobTitle__Rw_gn, h1')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const company = await page
      .locator('[data-test="employer-name"], .JobDetails_companyName__t9Ekp')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const location = await page
      .locator('[data-test="location"], .JobDetails_location__MbnUM')
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const salaryRaw = await page
      .locator(
        '[data-test="salary-estimate"], .SalaryEstimate_salaryRange__brHFy',
      )
      .first()
      .textContent()
      .catch(() => '')
      .then((t) => t?.trim() ?? '');

    const jdText = await page
      .locator(
        '[class*="JobDetails_jobDescription"], [data-test="job-description"], .desc',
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
