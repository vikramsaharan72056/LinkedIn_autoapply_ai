import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';

import { Job } from './database/entities/job.entity';
import { Application } from './database/entities/application.entity';
import { Profile } from './database/entities/profile.entity';
import { FollowUp } from './database/entities/follow-up.entity';
import { JobAlert } from './database/entities/job-alert.entity';
import { ApplicationResponse } from './database/entities/application-response.entity';
import { ContractLead } from './database/entities/contract-lead.entity';

import { AiModule } from './modules/ai/ai.module';
import { JobScraperModule } from './modules/job-scraper/job-scraper.module';
import { JobFilterModule } from './modules/job-filter/job-filter.module';
import { ProfileSyncerModule } from './modules/profile-syncer/profile-syncer.module';
import { JobProcessingModule } from './modules/job-processing/job-processing.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { NotificationIngestionModule } from './modules/notification-ingestion/notification-ingestion.module';
import { BrowserModule } from './modules/browser/browser.module';
import { LinkedInModule } from './modules/linkedin/linkedin.module';
import { AnswersModule } from './modules/answers/answers.module';
import { AssessmentModule } from './modules/assessment/assessment.module';
import { EasyApplyModule } from './modules/easy-apply/easy-apply.module';
import { EmailAlertsModule } from './modules/email-alerts/email-alerts.module';
import { AutopilotModule } from './modules/autopilot/autopilot.module';
import { HiristModule } from './modules/hirist/hirist.module';
import { JobSearchModule } from './modules/jobsearch/jobsearch.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { SessionModule } from './modules/session/session.module';
import { PostsModule } from './modules/posts/posts.module';
import { OutreachModule } from './modules/outreach/outreach.module';
import { FollowUpModule } from './modules/follow-up/follow-up.module';
import { SettingsModule } from './modules/settings/settings.module';
import { GatewaysModule } from './gateways/gateways.module';
import { QueuesModule } from './modules/queues/queues.module';
import { CommandsModule } from './modules/commands/commands.module';
import { DrainModule } from './modules/drain/drain.module';
import { HiristJudgeModule } from './modules/hirist-judge/hirist-judge.module';
import { LocalJudgeModule } from './modules/local-judge/local-judge.module';
import { PushModule } from './modules/push/push.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { ExternalApplyModule } from './modules/external-apply/external-apply.module';
import { ResponsesModule } from './modules/responses/responses.module';
import { ContractsModule } from './modules/contracts/contracts.module';
import { ScreenshotApplyModule } from './modules/screenshot-apply/screenshot-apply.module';
import { PhoneRelayModule } from './modules/phone-relay/phone-relay.module';
import { APP_ROLE } from './common/role';

/** Everything, in one process (role "all") or in the LinkedIn/core process (role "linkedin", minus Hirist). */
const FEATURE_MODULES = [
  AiModule,
  JobScraperModule,
  JobFilterModule,
  ProfileSyncerModule,
  JobProcessingModule,
  ApplicationsModule,
  NotificationIngestionModule,
  BrowserModule,
  LinkedInModule,
  AnswersModule,
  AssessmentModule,
  EasyApplyModule,
  EmailAlertsModule,
  AutopilotModule,
  HiristModule,
  JobSearchModule,
  AlertsModule,
  SessionModule,
  PostsModule,
  OutreachModule,
  FollowUpModule,
  SettingsModule,
  GatewaysModule,
  QueuesModule,
  CommandsModule,
  DrainModule,
  HiristJudgeModule,
  LocalJudgeModule,
  PushModule,
  WhatsAppModule,
  ExternalApplyModule,
  ResponsesModule,
  ContractsModule,
  ScreenshotApplyModule,
  PhoneRelayModule,
];

/** The Hirist worker (role "hirist"): its own Chrome, scan and apply engines, and only the shared pieces they need. */
const HIRIST_WORKER_MODULES = [SettingsModule, AnswersModule, GatewaysModule, HiristModule];

const MODULES_FOR_ROLE = APP_ROLE === 'hirist' ? HIRIST_WORKER_MODULES : APP_ROLE === 'linkedin' ? FEATURE_MODULES.filter((m) => m !== HiristModule) : FEATURE_MODULES;

@Module({
  imports: [
    // Config
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    // Database
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get('DB_HOST', 'localhost'),
        port: config.get<number>('DB_PORT', 5432),
        username: config.get('DB_USERNAME', 'autoapply'),
        password: config.get('DB_PASSWORD', 'autoapply_secret'),
        database: config.get('DB_DATABASE', 'autoapply'),
        entities: [Job, Application, Profile, FollowUp, JobAlert, ApplicationResponse, ContractLead],
        // Auto-creates tables in dev. Only the core syncs the schema; a worker process must not race it.
        synchronize: APP_ROLE !== 'hirist',
        // Full query logging floods the console (and the tee'd log) and starves the machine.
        logging: ['error', 'warn', 'schema'],
      }),
    }),

    // Scheduler for cron jobs
    ScheduleModule.forRoot(),

    // Feature modules, by process role (AUTOAPPLY_ROLE=all | linkedin | hirist; see src/common/role.ts)
    ...MODULES_FOR_ROLE,
  ],
})
export class AppModule {}
