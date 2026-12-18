import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { AutopilotService } from './autopilot.service';
import { AutopilotController } from './autopilot.controller';
import { SettingsModule } from '../settings/settings.module';
import { AssessmentModule } from '../assessment/assessment.module';
import { EasyApplyModule } from '../easy-apply/easy-apply.module';
import { BrowserModule } from '../browser/browser.module';
import { AiModule } from '../ai/ai.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { LinkedInModule } from '../linkedin/linkedin.module';
import { HiristJudgeModule } from '../hirist-judge/hirist-judge.module';
import { LocalJudgeModule } from '../local-judge/local-judge.module';

@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), SettingsModule, AssessmentModule, EasyApplyModule, BrowserModule, AiModule, GatewaysModule, LinkedInModule, HiristJudgeModule, LocalJudgeModule],
  providers: [AutopilotService],
  controllers: [AutopilotController],
  exports: [AutopilotService],
})
export class AutopilotModule {}
