import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JobAlert } from '../../database/entities/job-alert.entity';
import { Job } from '../../database/entities/job.entity';
import { EmailAlertsService } from './email-alerts.service';
import { EmailAlertsController } from './email-alerts.controller';
import { SettingsModule } from '../settings/settings.module';
import { BrowserModule } from '../browser/browser.module';
import { LinkedInModule } from '../linkedin/linkedin.module';
import { AssessmentModule } from '../assessment/assessment.module';
import { GatewaysModule } from '../../gateways/gateways.module';

@Module({
  imports: [TypeOrmModule.forFeature([JobAlert, Job]), SettingsModule, BrowserModule, LinkedInModule, AssessmentModule, GatewaysModule],
  providers: [EmailAlertsService],
  controllers: [EmailAlertsController],
  exports: [EmailAlertsService],
})
export class EmailAlertsModule {}
