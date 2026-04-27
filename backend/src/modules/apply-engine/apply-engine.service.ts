import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { chromium, Browser } from 'playwright';
import { Application } from '../../database/entities/application.entity';
import { Profile, ProfileSource } from '../../database/entities/profile.entity';
import { JobPlatform } from '../../database/entities/job.entity';
import { LinkedInEasyApplyStrategy } from './strategies/linkedin-easy-apply.strategy';

@Injectable()
export class ApplyEngineService {
  private readonly logger = new Logger(ApplyEngineService.name);

  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    @InjectRepository(Profile)
    private readonly profileRepo: Repository<Profile>,
    private readonly configService: ConfigService,
  ) {}

  async submitApplication(applicationId: string): Promise<{ success: boolean; error?: string }> {
    this.logger.log(`Starting automated submission for application: ${applicationId}`);

    const application = await this.applicationRepo.findOne({
      where: { id: applicationId },
      relations: ['job'],
    });

    if (!application) {
      return { success: false, error: 'Application not found' };
    }

    const profile = await this.profileRepo.findOne({
      where: { source: ProfileSource.LINKEDIN },
    });

    if (!profile) {
      return { success: false, error: 'LinkedIn profile not synced' };
    }

    const linkedInSessionCookie = this.configService.get<string>('LINKEDIN_SESSION_COOKIE');
    if (!linkedInSessionCookie) {
      return { success: false, error: 'LinkedIn session cookie not configured' };
    }

    let browser: Browser | null = null;
    try {
      browser = await chromium.launch({
        headless: false, // Run in non-headless so user can observe if needed
      });
      const context = await browser.newContext();
      const page = await context.newPage();

      let result;

      // Select strategy based on platform
      switch (application.job.platform) {
        case JobPlatform.LINKEDIN:
          this.logger.log('Using LinkedIn Easy Apply strategy');
          const strategy = new LinkedInEasyApplyStrategy();
          result = await strategy.apply(page, application, profile, linkedInSessionCookie);
          break;
        default:
          result = { success: false, error: `Automated apply not supported for platform: ${application.job.platform}` };
      }

      if (result.success) {
        this.logger.log(`Application submitted successfully: ${result.message}`);
      } else {
        this.logger.error(`Application submission failed: ${result.error}`);
      }

      return result;
    } catch (err: any) {
      this.logger.error(`Error during automated application: ${err.message}`, err.stack);
      return { success: false, error: err.message };
    } finally {
      if (browser) {
        // Wait a bit before closing so we can see the result
        setTimeout(async () => {
          await browser!.close();
        }, 5000);
      }
    }
  }
}
