import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { chromium, Browser, BrowserContext } from 'playwright';
import { Job, JobPlatform } from '../../database/entities/job.entity';
import { LinkedInScraper } from './scrapers/linkedin.scraper';
import { NaukriScraper } from './scrapers/naukri.scraper';
import { IndeedScraper } from './scrapers/indeed.scraper';
import { WellfoundScraper } from './scrapers/wellfound.scraper';
import { CutshortScraper } from './scrapers/cutshort.scraper';
import { GlassdoorScraper } from './scrapers/glassdoor.scraper';
import { GenericScraper } from './scrapers/generic.scraper';

@Injectable()
export class JobScraperService {
  private readonly logger = new Logger(JobScraperService.name);
  private browser: Browser | null = null;

  constructor(
    @InjectRepository(Job)
    private readonly jobRepo: Repository<Job>,
  ) {}

  detectPlatform(url: string): JobPlatform {
    if (url.includes('linkedin.com')) return JobPlatform.LINKEDIN;
    if (url.includes('naukri.com')) return JobPlatform.NAUKRI;
    if (url.includes('instahire.in') || url.includes('instahire.com'))
      return JobPlatform.INSTAHIRE;
    if (url.includes('wellfound.com') || url.includes('angel.co'))
      return JobPlatform.WELLFOUND;
    if (url.includes('indeed.com')) return JobPlatform.INDEED;
    if (url.includes('glassdoor.com')) return JobPlatform.GLASSDOOR;
    if (url.includes('cutshort.io')) return JobPlatform.CUTSHORT;
    if (url.includes('internshala.com')) return JobPlatform.INTERNSHALA;
    if (url.includes('ycombinator.com') || url.includes('workatastartup.com'))
      return JobPlatform.YC_JOBS;
    return JobPlatform.OTHER;
  }

  private async getBrowser(): Promise<Browser> {
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
    }
    return this.browser;
  }

  async scrapeJob(url: string): Promise<Job> {
    this.logger.log(`Scraping job from URL: ${url}`);

    // Check if already scraped
    const existing = await this.jobRepo.findOne({ where: { url } });
    if (existing) {
      this.logger.log(`Job already exists in DB: ${url}`);
      return existing;
    }

    const platform = this.detectPlatform(url);
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });

    const page = await context.newPage();

    try {
      let scrapedData;

      switch (platform) {
        case JobPlatform.LINKEDIN:
          scrapedData = await new LinkedInScraper().scrape(page, url);
          break;
        case JobPlatform.NAUKRI:
          scrapedData = await new NaukriScraper().scrape(page, url);
          break;
        case JobPlatform.INDEED:
          scrapedData = await new IndeedScraper().scrape(page, url);
          break;
        case JobPlatform.WELLFOUND:
          scrapedData = await new WellfoundScraper().scrape(page, url);
          break;
        case JobPlatform.CUTSHORT:
          scrapedData = await new CutshortScraper().scrape(page, url);
          break;
        case JobPlatform.GLASSDOOR:
          scrapedData = await new GlassdoorScraper().scrape(page, url);
          break;
        default:
          scrapedData = await new GenericScraper().scrape(page, url);
      }

      const job = this.jobRepo.create({
        url,
        platform,
        title: scrapedData.title || 'Unknown Position',
        company: scrapedData.company || 'Unknown Company',
        location: scrapedData.location,
        salaryRaw: scrapedData.salaryRaw,
        isRemote: scrapedData.isRemote,
        jdText: scrapedData.jdText,
        applyUrl: scrapedData.applyUrl || url,
        techStack: scrapedData.techStack,
      });

      return await this.jobRepo.save(job);
    } finally {
      await context.close();
    }
  }

  async closeBrowser(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }
}
