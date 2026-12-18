import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { SettingsModule } from '../settings/settings.module';
import { AssessmentModule } from '../assessment/assessment.module';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { AlertsModule } from '../alerts/alerts.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { HiristJudgeModule } from '../hirist-judge/hirist-judge.module';
import { LocalJudgeModule } from '../local-judge/local-judge.module';
import { DrainService } from './drain.service';
import { DrainController } from './drain.controller';

/** "Finish everything": drive every job of each board to applied or dropped, lanes side by side. */
@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), SettingsModule, AssessmentModule, AutopilotModule, AlertsModule, GatewaysModule, HiristJudgeModule, LocalJudgeModule],
  providers: [DrainService],
  controllers: [DrainController],
  exports: [DrainService],
})
export class DrainModule {}
