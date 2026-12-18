import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { AssessmentModule } from '../assessment/assessment.module';
import { HiristJudgeModule } from '../hirist-judge/hirist-judge.module';
import { AiModule } from '../ai/ai.module';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { LocalJudgeService } from './local-judge.service';
import { LocalJudgeController } from './local-judge.controller';

/** LinkedIn judge that runs on this laptop instead of Claude Desktop (owner rule 2026-10-31). Core process only. */
@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), AssessmentModule, HiristJudgeModule, AiModule, SettingsModule, GatewaysModule],
  providers: [LocalJudgeService],
  controllers: [LocalJudgeController],
  exports: [LocalJudgeService],
})
export class LocalJudgeModule {}
