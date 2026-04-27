import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';

import { Job } from './database/entities/job.entity';
import { Application } from './database/entities/application.entity';
import { Profile } from './database/entities/profile.entity';
import { FollowUp } from './database/entities/follow-up.entity';

import { AiModule } from './modules/ai/ai.module';
import { JobScraperModule } from './modules/job-scraper/job-scraper.module';
import { JobFilterModule } from './modules/job-filter/job-filter.module';
import { ProfileSyncerModule } from './modules/profile-syncer/profile-syncer.module';
import { JobProcessingModule } from './modules/job-processing/job-processing.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { NotificationIngestionModule } from './modules/notification-ingestion/notification-ingestion.module';
import { ApplyEngineModule } from './modules/apply-engine/apply-engine.module';
import { FollowUpModule } from './modules/follow-up/follow-up.module';
import { SettingsModule } from './modules/settings/settings.module';
import { GatewaysModule } from './gateways/gateways.module';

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
        entities: [Job, Application, Profile, FollowUp],
        synchronize: true, // Auto-creates tables in dev
        logging: config.get('NODE_ENV') === 'development',
      }),
    }),

    // Scheduler for cron jobs
    ScheduleModule.forRoot(),

    // Feature modules
    AiModule,
    JobScraperModule,
    JobFilterModule,
    ProfileSyncerModule,
    JobProcessingModule,
    ApplicationsModule,
    NotificationIngestionModule,
    ApplyEngineModule,
    FollowUpModule,
    SettingsModule,
    GatewaysModule,
  ],
})
export class AppModule {}
