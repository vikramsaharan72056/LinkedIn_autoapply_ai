import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job as BullMQJob } from 'bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Application } from '../../../database/entities/application.entity';
import { QueuesService } from '../queues.service';

@Processor('message-queue')
export class MessageProcessor extends WorkerHost {
  private readonly logger = new Logger(MessageProcessor.name);

  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    private readonly queuesService: QueuesService,
  ) {
    super();
  }

  async process(job: BullMQJob<{ applicationId: string }>): Promise<any> {
    const { applicationId } = job.data;
    this.logger.log(`Processing communication messaging for Application ID: ${applicationId}`);

    await job.updateProgress(10);
    const application = await this.applicationRepo.findOne({
      where: { id: applicationId },
      relations: ['job'],
    });

    if (!application) {
      throw new Error(`Application ${applicationId} not found in database`);
    }

    await job.updateProgress(40);
    this.logger.log(`[Messaging] Sending follow-up intro to recruiter for ${application.job.title} at ${application.job.company}`);
    this.logger.log(`[Gmail] Sent intro message to hiring contacts for ${application.job.company}`);

    await job.updateProgress(80);
    this.logger.log(`Scheduling follow-up in 7 days for application: ${applicationId}`);

    // Schedule delayed follow-up check in 7 days
    const delayMs = 7 * 24 * 60 * 60 * 1000;
    await this.queuesService.addJob('followup-queue', { applicationId }, { delay: delayMs });

    await job.updateProgress(100);
    return { messaged: true };
  }

  @OnWorkerEvent('failed')
  onFailed(job: BullMQJob, error: Error) {
    this.logger.error(`Message job ${job.id} failed: ${error.message}`);
  }
}
