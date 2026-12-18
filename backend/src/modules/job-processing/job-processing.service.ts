import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Application, ApplicationStatus } from '../../database/entities/application.entity';
import { Job } from '../../database/entities/job.entity';
import { QueuesService } from '../queues/queues.service';
import type { EventsGateway } from '../../gateways/events.gateway';

export interface ProcessJobResult {
  success: boolean;
  jobId?: string;
  applicationId?: string;
  filterPassed?: boolean;
  filterReason?: string;
  coverLetter?: string;
  error?: string;
}

/**
 * Legacy URL pipeline for non-LinkedIn boards: scrape -> filter -> generate.
 * The LinkedIn Easy Apply flow lives in modules/linkedin, assessment and easy-apply.
 */
@Injectable()
export class JobProcessingService {
  private readonly logger = new Logger(JobProcessingService.name);

  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    @InjectRepository(Job)
    private readonly jobRepo: Repository<Job>,
    private readonly queuesService: QueuesService,
    @Optional() private readonly eventsGateway: EventsGateway,
  ) {}

  async processJobUrl(
    url: string,
    preScrapedDetails?: {
      title?: string;
      company?: string;
      jdText?: string;
      isRemote?: boolean;
      location?: string;
    },
  ): Promise<ProcessJobResult> {
    if (!url || !url.trim()) {
      return { success: false, error: 'A job URL is required' };
    }
    this.logger.log(`Queueing job URL: ${url}`);
    try {
      await this.queuesService.addJob('scrape-queue', { url, preScrapedDetails });
      return { success: true, coverLetter: 'Job scraping and filtering queued successfully...' };
    } catch (err) {
      const error = err as Error;
      this.logger.error(`Failed to queue job URL: ${url}`, error);
      return { success: false, error: error.message };
    }
  }

  /** Queue an already-assessed application for automated Easy Apply. */
  async approveAndSubmit(applicationId: string): Promise<{ success: boolean }> {
    const application = await this.applicationRepo.findOne({
      where: { id: applicationId },
      relations: ['job'],
    });
    if (!application) throw new Error(`Application ${applicationId} not found`);

    await this.queuesService.addJob('apply-queue', { applicationId });
    this.logger.log(`Application ${applicationId} queued for automated submission`);
    this.eventsGateway?.emitApplyStatus({
      applicationId,
      status: ApplicationStatus.APPLYING,
      company: application.job.company,
    });
    return { success: true };
  }

  statusUpdate(data: any) {
    this.logger.log(`Status update: [${data.stage}] ${data.status}`);
    this.eventsGateway?.server.emit('hunt:status', data);
    return { success: true };
  }
}
