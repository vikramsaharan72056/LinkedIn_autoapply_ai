import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { SettingsModule } from '../settings/settings.module';
import { AnswersModule } from '../answers/answers.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { HiristBrowserService } from './hirist-browser.service';
import { HiristJobsService } from './hirist-jobs.service';
import { HiristApplyService } from './hirist-apply.service';
import { HiristController } from './hirist.controller';

/** Hirist (hirist.tech) as a second job source and apply channel, driven through the AutoApply Chrome profile. */
@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), SettingsModule, AnswersModule, GatewaysModule],
  providers: [HiristBrowserService, HiristJobsService, HiristApplyService],
  controllers: [HiristController],
  exports: [HiristBrowserService, HiristJobsService, HiristApplyService],
})
export class HiristModule {}
