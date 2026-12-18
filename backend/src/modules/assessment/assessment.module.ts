import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { AssessmentService } from './assessment.service';
import { AssessmentController } from './assessment.controller';
import { AssessmentBatchController } from './assessment-batch.controller';
import { MasterResumeService } from './master-resume.service';
import { ResumeBuilderService } from './resume-builder.service';
import { SettingsModule } from '../settings/settings.module';
import { AiModule } from '../ai/ai.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { ProfileSyncerModule } from '../profile-syncer/profile-syncer.module';
import { AnswersModule } from '../answers/answers.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Job, Application]),
    SettingsModule,
    AiModule,
    GatewaysModule,
    ProfileSyncerModule,
    AnswersModule,
  ],
  providers: [AssessmentService, MasterResumeService, ResumeBuilderService],
  controllers: [AssessmentController, AssessmentBatchController],
  exports: [AssessmentService, MasterResumeService, ResumeBuilderService],
})
export class AssessmentModule {}
