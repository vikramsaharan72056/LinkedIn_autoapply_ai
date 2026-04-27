import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Application } from '../../database/entities/application.entity';
import { Job } from '../../database/entities/job.entity';
import { JobProcessingService } from './job-processing.service';
import { JobProcessingController } from './job-processing.controller';
import { AiModule } from '../ai/ai.module';
import { JobScraperModule } from '../job-scraper/job-scraper.module';
import { JobFilterModule } from '../job-filter/job-filter.module';
import { ProfileSyncerModule } from '../profile-syncer/profile-syncer.module';
import { ApplyEngineModule } from '../apply-engine/apply-engine.module';
import { GatewaysModule } from '../../gateways/gateways.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Application, Job]),
    AiModule,
    JobScraperModule,
    JobFilterModule,
    ProfileSyncerModule,
    ApplyEngineModule,
    GatewaysModule,
  ],
  providers: [JobProcessingService],
  controllers: [JobProcessingController],
  exports: [JobProcessingService],
})
export class JobProcessingModule {}
