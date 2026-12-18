import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job as BullMQJob } from 'bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Application, ApplicationStatus } from '../../../database/entities/application.entity';
import { FollowUp, FollowUpStatus } from '../../../database/entities/follow-up.entity';
import { AiService } from '../../ai/ai.service';

@Processor('followup-queue')
export class FollowUpProcessor extends WorkerHost {
  private readonly logger = new Logger(FollowUpProcessor.name);

  constructor(
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    @InjectRepository(FollowUp)
    private readonly followUpRepo: Repository<FollowUp>,
    private readonly aiService: AiService,
  ) {
    super();
  }

  async process(job: BullMQJob<{ applicationId: string }>): Promise<any> {
    const { applicationId } = job.data;
    this.logger.log(`Processing delayed follow-up check for Application ID: ${applicationId}`);

    await job.updateProgress(10);
    const application = await this.applicationRepo.findOne({
      where: { id: applicationId },
      relations: ['job'],
    });

    if (!application) {
      this.logger.warn(`Application ${applicationId} not found in DB. Skipping follow-up.`);
      await job.updateProgress(100);
      return;
    }

    await job.updateProgress(30);

    if (application.status === ApplicationStatus.APPLIED && !application.followUpSent) {
      this.logger.log(`Application ${applicationId} still in APPLIED status with no response. Generating follow-up...`);

      const message = await this.aiService.generateFollowUpMessage(
        'Candidate',
        application.job.company,
        application.job.title,
        application.appliedAt ? application.appliedAt.toLocaleDateString() : new Date().toLocaleDateString(),
        application.coverLetter?.substring(0, 100) || '',
      );

      await job.updateProgress(60);

      const followUp = this.followUpRepo.create({
        applicationId: application.id,
        scheduledAt: new Date(),
        message,
        status: FollowUpStatus.PENDING,
      });

      await this.followUpRepo.save(followUp);

      followUp.status = FollowUpStatus.SENT;
      followUp.sentAt = new Date();
      await this.followUpRepo.save(followUp);

      application.followUpSent = true;
      application.followUpSentAt = new Date();
      await this.applicationRepo.save(application);

      this.logger.log(`Follow-up sent successfully for application ${applicationId} to ${application.job.company}`);
    } else {
      this.logger.log(`Application ${applicationId} has response or follow-up already processed. Skipping.`);
    }

    await job.updateProgress(100);
    return { followupTriggered: true };
  }

  @OnWorkerEvent('failed')
  onFailed(job: BullMQJob, error: Error) {
    this.logger.error(`FollowUp job ${job.id} failed: ${error.message}`);
  }
}
