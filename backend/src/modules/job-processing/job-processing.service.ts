import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { Job } from '../../database/entities/job.entity';
import { AiService } from '../ai/ai.service';
import { ProfileSyncerService } from '../profile-syncer/profile-syncer.service';
import { JobScraperService } from '../job-scraper/job-scraper.service';
import { JobFilterService } from '../job-filter/job-filter.service';
import { ApplyEngineService } from '../apply-engine/apply-engine.service';
import type { EventsGateway } from '../../gateways/events.gateway';

export interface ProcessJobResult {
  success: boolean;
  jobId?: string;
  applicationId?: string;
  filterPassed?: boolean;
  filterReason?: string;
  coverLetter?: string;
  screeningQA?: { question: string; answer: string; confidence: number }[];
  error?: string;
}

@Injectable()
export class JobProcessingService {
  private readonly logger = new Logger(JobProcessingService.name);

  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    @InjectRepository(Job)
    private readonly jobRepo: Repository<Job>,
    private readonly jobScraperService: JobScraperService,
    private readonly jobFilterService: JobFilterService,
    private readonly aiService: AiService,
    private readonly profileSyncerService: ProfileSyncerService,
    private readonly applyEngineService: ApplyEngineService,
    @Optional() private readonly eventsGateway: EventsGateway,
  ) {}

  async processJobUrl(url: string): Promise<ProcessJobResult> {
    this.logger.log(`Processing job URL: ${url}`);

    try {
      // Step 1: Scrape
      const job = await this.jobScraperService.scrapeJob(url);

      // Step 2: Filter
      const filterResult = await this.jobFilterService.filterJob(job);
      if (!filterResult.passed) {
        this.logger.log(`Job filtered out: ${filterResult.reason}`);
        return {
          success: true,
          jobId: job.id,
          filterPassed: false,
          filterReason: filterResult.reason,
        };
      }

      // Step 3: Get profile / resume
      const resumeText = await this.profileSyncerService.buildMasterResumeText();
      if (!resumeText) {
        this.logger.warn('No profile data found — cannot generate application materials');
        return { success: false, error: 'No profile data. Please sync your LinkedIn/GitHub first.' };
      }

      // Step 4: AI generation
      const [coverLetter, resumeTailor] = await Promise.all([
        this.aiService.generateCoverLetter(job.jdText, resumeText, job.company, job.title),
        this.aiService.tailorResume(job.jdText, resumeText),
      ]);

      // Step 5: Create application record (pending review)
      const application = this.applicationRepo.create({
        job,
        jobId: job.id,
        status: ApplicationStatus.PENDING_REVIEW,
        coverLetter,
        screeningQA: [],
      });

      const savedApp = await this.applicationRepo.save(application);

      this.logger.log(`✅ Application created: ${savedApp.id} for ${job.company}`);

      const result: ProcessJobResult = {
        success: true,
        jobId: job.id,
        applicationId: savedApp.id,
        filterPassed: true,
        coverLetter,
        screeningQA: [],
      };

      this.eventsGateway?.emitJobProcessed({ jobId: job.id, company: job.company, title: job.title, platform: job.platform });
      this.eventsGateway?.emitApplicationUpdate({ applicationId: savedApp.id, status: savedApp.status, company: job.company });

      return result;
    } catch (err) {
      this.logger.error(`Failed to process job URL: ${url}`, err);
      return { success: false, error: err.message };
    }
  }

  async approveAndSubmit(applicationId: string): Promise<{ success: boolean }> {
    const application = await this.applicationRepo.findOne({
      where: { id: applicationId },
      relations: ['job'],
    });

    if (!application) throw new Error(`Application ${applicationId} not found`);

    // Mark as applied
    application.status = ApplicationStatus.APPLIED;
    application.appliedAt = new Date();
    await this.applicationRepo.save(application);

    // Run Playwright submission
    const result = await this.applyEngineService.submitApplication(applicationId);

    if (!result.success) {
      this.logger.error(`Automated submission failed: ${result.error}`);
      return { success: false };
    }

    // Schedule follow-up for 7 days from now
    this.logger.log(`Application ${applicationId} approved, submitted, and marked as applied`);

    this.eventsGateway?.emitApplyStatus({ applicationId, status: ApplicationStatus.APPLIED, company: application.job.company });

    return { success: true };
  }
}
