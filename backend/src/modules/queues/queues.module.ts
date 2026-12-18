import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueuesService } from './queues.service';
import { ScrapeProcessor } from './processors/scrape.processor';
import { ScoreProcessor } from './processors/score.processor';
import { GenerateProcessor } from './processors/generate.processor';
import { ApplyProcessor } from './processors/apply.processor';
import { MessageProcessor } from './processors/message.processor';
import { FollowUpProcessor } from './processors/followup.processor';
import { JobScraperModule } from '../job-scraper/job-scraper.module';
import { JobFilterModule } from '../job-filter/job-filter.module';
import { ProfileSyncerModule } from '../profile-syncer/profile-syncer.module';
import { AiModule } from '../ai/ai.module';
import { EasyApplyModule } from '../easy-apply/easy-apply.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { FollowUp } from '../../database/entities/follow-up.entity';
import { FollowUpModule } from '../follow-up/follow-up.module';
import { SettingsModule } from '../settings/settings.module';


@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.get<string>('REDIS_HOST', 'localhost'),
          port: configService.get<number>('REDIS_PORT', 6379),
        },
      }),
    }),
    BullModule.registerQueue(
      { name: 'scrape-queue' },
      { name: 'score-queue' },
      { name: 'generate-queue' },
      { name: 'apply-queue' },
      { name: 'message-queue' },
      { name: 'followup-queue' },
    ),
    TypeOrmModule.forFeature([Job, Application, FollowUp]),
    JobScraperModule,
    JobFilterModule,
    ProfileSyncerModule,
    AiModule,
    EasyApplyModule,
    GatewaysModule,
    forwardRef(() => FollowUpModule),
    SettingsModule,
  ],
  providers: [
    QueuesService,
    ScrapeProcessor,
    ScoreProcessor,
    GenerateProcessor,
    ApplyProcessor,
    MessageProcessor,
    FollowUpProcessor,
  ],
  exports: [QueuesService, BullModule],
})
export class QueuesModule {}
