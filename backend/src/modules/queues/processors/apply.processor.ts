import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job as BullMQJob } from 'bullmq';
import { Logger } from '@nestjs/common';
import { EasyApplyService } from '../../easy-apply/easy-apply.service';
import { QueuesService } from '../queues.service';

@Processor('apply-queue', {
  concurrency: 1, // one wizard at a time in the user's Chrome
  limiter: { max: 2, duration: 60000 },
})
export class ApplyProcessor extends WorkerHost {
  private readonly logger = new Logger(ApplyProcessor.name);

  constructor(
    private readonly easyApply: EasyApplyService,
    private readonly queuesService: QueuesService,
  ) {
    super();
  }

  async process(job: BullMQJob<{ applicationId: string }>): Promise<any> {
    const { applicationId } = job.data;
    this.logger.log(`Automated Easy Apply for application ${applicationId}`);
    await job.updateProgress(10);

    const result = await this.easyApply.apply(applicationId);
    await job.updateProgress(90);

    if (!result.success) {
      // Do not retry: the engine already recorded the reason and the dialog
      // may be left open for the user to finish manually.
      this.logger.warn(`Apply did not complete: ${result.error}`);
      return result;
    }

    await this.queuesService.addJob('message-queue', { applicationId });
    await job.updateProgress(100);
    return result;
  }

  @OnWorkerEvent('failed')
  onFailed(job: BullMQJob, error: Error) {
    this.logger.error(`Apply job ${job.id} failed: ${error.message}`);
  }
}
