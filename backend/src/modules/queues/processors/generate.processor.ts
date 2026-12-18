import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job as BullMQJob } from 'bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Job } from '../../../database/entities/job.entity';
import { Application, ApplicationStatus } from '../../../database/entities/application.entity';
import { Profile } from '../../../database/entities/profile.entity';
import { ProfileSyncerService } from '../../profile-syncer/profile-syncer.service';
import { AiService } from '../../ai/ai.service';
import { SettingsService } from '../../settings/settings.service';
import { QueuesService } from '../queues.service';
import { EventsGateway } from '../../../gateways/events.gateway';

@Processor('generate-queue')
export class GenerateProcessor extends WorkerHost {
  private readonly logger = new Logger(GenerateProcessor.name);

  constructor(
    @InjectRepository(Job)
    private readonly jobRepo: Repository<Job>,
    @InjectRepository(Application)
    private readonly applicationRepo: Repository<Application>,
    private readonly profileSyncerService: ProfileSyncerService,
    private readonly aiService: AiService,
    private readonly settingsService: SettingsService,
    private readonly queuesService: QueuesService,
    private readonly eventsGateway: EventsGateway,
  ) {
    super();
  }

  async process(job: BullMQJob<{ jobId: string }>): Promise<any> {
    const { jobId } = job.data;
    this.logger.log(`Generating application materials for Job ID: ${jobId}`);

    await job.updateProgress(10);
    const jobEntity = await this.jobRepo.findOne({ where: { id: jobId } });
    if (!jobEntity) {
      throw new Error(`Job ${jobId} not found in database`);
    }

    await job.updateProgress(20);
    const resumeText = await this.profileSyncerService.buildMasterResumeText();
    if (!resumeText) {
      throw new Error('No profile data found — cannot generate application materials');
    }

    await job.updateProgress(40);
    const [coverLetter, resumeTailor] = await Promise.all([
      this.aiService.generateCoverLetter(
        jobEntity.jdText,
        resumeText,
        jobEntity.company,
        jobEntity.title,
      ),
      this.aiService.tailorResume(jobEntity.jdText, resumeText),
    ]);

    await job.updateProgress(80);

    // Create the Application record in DB with PENDING_REVIEW status
    const application = this.applicationRepo.create({
      job: jobEntity,
      jobId: jobEntity.id,
      status: ApplicationStatus.ASSESSED,
      coverLetter,
      screeningQA: [],
      resumeJson: resumeTailor as any,
    });

    const savedApp = await this.applicationRepo.save(application);
    this.logger.log(`✅ Application created: ${savedApp.id} for ${jobEntity.company}`);

    this.eventsGateway.emitJobProcessed({
      jobId: jobEntity.id,
      company: jobEntity.company,
      title: jobEntity.title,
      platform: jobEntity.platform,
    });
    this.eventsGateway.emitApplicationUpdate({
      applicationId: savedApp.id,
      status: savedApp.status,
      company: jobEntity.company,
    });

    // Check if auto-apply is enabled
    const settings = this.settingsService.getRaw();
    const autoApplyEnabled = settings.autoApply?.enabled === true;

    if (autoApplyEnabled) {
      this.logger.log(`AutoApply is enabled. Queueing Application ${savedApp.id} in apply-queue.`);
      await this.queuesService.addJob('apply-queue', { applicationId: savedApp.id });
    } else {
      this.logger.log(`AutoApply is disabled. Application ${savedApp.id} is pending human review.`);
    }

    await job.updateProgress(100);
    return { applicationId: savedApp.id, autoApplied: autoApplyEnabled };
  }

  @OnWorkerEvent('failed')
  onFailed(job: BullMQJob, error: Error) {
    this.logger.error(`Generate job ${job.id} failed: ${error.message}`);
  }
}
