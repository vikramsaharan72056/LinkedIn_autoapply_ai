import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job as BullMQJob } from 'bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from '../../../database/entities/job.entity';
import { JobFilterService } from '../../job-filter/job-filter.service';
import { QueuesService } from '../queues.service';

@Processor('score-queue')
export class ScoreProcessor extends WorkerHost {
  private readonly logger = new Logger(ScoreProcessor.name);

  constructor(
    @InjectRepository(Job)
    private readonly jobRepo: Repository<Job>,
    private readonly jobFilterService: JobFilterService,
    private readonly queuesService: QueuesService,
  ) {
    super();
  }

  async process(job: BullMQJob<{ jobId: string }>): Promise<any> {
    const { jobId } = job.data;
    this.logger.log(`Processing fit scoring/filtering for Job ID: ${jobId}`);

    await job.updateProgress(10);
    const jobEntity = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!jobEntity) {
      throw new Error(`Job ${jobId} not found in database`);
    }

    await job.updateProgress(30);
    const filterResult = await this.jobFilterService.filterJob(jobEntity);
    await job.updateProgress(80);

    if (filterResult.passed) {
      this.logger.log(`Job ${jobEntity.title} passed filters. Forwarding to generate-queue.`);
      await this.queuesService.addJob('generate-queue', { jobId });
    } else {
      this.logger.log(`Job ${jobEntity.title} at ${jobEntity.company} filtered out: ${filterResult.reason}`);
    }

    await job.updateProgress(100);
    return { passed: filterResult.passed, reason: filterResult.reason };
  }

  @OnWorkerEvent('failed')
  onFailed(job: BullMQJob, error: Error) {
    this.logger.error(`Score job ${job.id} failed: ${error.message}`);
  }
}
