import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job as BullMQJob } from 'bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from '../../../database/entities/job.entity';
import { JobScraperService } from '../../job-scraper/job-scraper.service';
import { QueuesService } from '../queues.service';

@Processor('scrape-queue')
export class ScrapeProcessor extends WorkerHost {
  private readonly logger = new Logger(ScrapeProcessor.name);

  constructor(
    @InjectRepository(Job)
    private readonly jobRepo: Repository<Job>,
    private readonly jobScraperService: JobScraperService,
    private readonly queuesService: QueuesService,
  ) {
    super();
  }

  async process(job: BullMQJob<{ url: string; preScrapedDetails?: any }>): Promise<any> {
    const { url, preScrapedDetails } = job.data;
    this.logger.log(`Processing scraping job for URL: ${url}`);

    await job.updateProgress(10);
    let jobEntity: Job;

    if (preScrapedDetails && preScrapedDetails.jdText) {
      this.logger.log(`Using pre-scraped details for URL: ${url}`);
      const existingJob = await this.jobRepo.findOne({ where: { url } });
      if (existingJob) {
        jobEntity = existingJob;
      } else {
        jobEntity = this.jobRepo.create({
          url,
          platform: this.jobScraperService.detectPlatform(url),
          title: preScrapedDetails.title || 'Unknown Position',
          company: preScrapedDetails.company || 'Unknown Company',
          location: preScrapedDetails.location || '',
          isRemote: preScrapedDetails.isRemote || false,
          jdText: preScrapedDetails.jdText,
          applyUrl: url,
        });
        jobEntity = await this.jobRepo.save(jobEntity);
      }
    } else {
      await job.updateProgress(30);
      jobEntity = await this.jobScraperService.scrapeJob(url);
    }

    await job.updateProgress(80);
    this.logger.log(`Successfully scraped job: ${jobEntity.title} at ${jobEntity.company}`);

    await this.queuesService.addJob('score-queue', { jobId: jobEntity.id });
    await job.updateProgress(100);
    return { jobId: jobEntity.id };
  }

  @OnWorkerEvent('failed')
  onFailed(job: BullMQJob, error: Error) {
    this.logger.error(`Scrape job ${job.id} failed: ${error.message}`);
  }
}
