import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class QueuesService {
  private readonly logger = new Logger(QueuesService.name);

  constructor(
    @InjectQueue('scrape-queue') private readonly scrapeQueue: Queue,
    @InjectQueue('score-queue') private readonly scoreQueue: Queue,
    @InjectQueue('generate-queue') private readonly generateQueue: Queue,
    @InjectQueue('apply-queue') private readonly applyQueue: Queue,
    @InjectQueue('message-queue') private readonly messageQueue: Queue,
    @InjectQueue('followup-queue') private readonly followupQueue: Queue,
  ) {}

  async addJob(queueName: string, data: any, opts?: any): Promise<any> {
    this.logger.log(`Adding job to queue ${queueName} with data: ${JSON.stringify(data)}`);
    const defaultOpts = {
      attempts: 1,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
      ...opts,
    };

    switch (queueName) {
      case 'scrape-queue':
        return this.scrapeQueue.add('scrape', data, defaultOpts);
      case 'score-queue':
        return this.scoreQueue.add('score', data, defaultOpts);
      case 'generate-queue':
        return this.generateQueue.add('generate', data, defaultOpts);
      case 'apply-queue':
        return this.applyQueue.add('apply', data, defaultOpts);
      case 'message-queue':
        return this.messageQueue.add('message', data, defaultOpts);
      case 'followup-queue':
        return this.followupQueue.add('followup', data, defaultOpts);
      default:
        throw new Error(`Queue ${queueName} does not exist`);
    }
  }
}
