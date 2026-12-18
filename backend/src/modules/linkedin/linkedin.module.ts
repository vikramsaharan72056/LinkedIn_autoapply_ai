import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { LinkedInJobsService } from './linkedin-jobs.service';
import { LinkedInHiringService } from './linkedin-hiring.service';
import { LinkedInNotificationsService } from './linkedin-notifications.service';
import { LinkedInProfileService } from './linkedin-profile.service';
import { LinkedInSavedJobsService } from './linkedin-saved-jobs.service';
import { LinkedInFeedService } from './linkedin-feed.service';
import { LinkedInController } from './linkedin.controller';
import { BrowserModule } from '../browser/browser.module';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';

@Module({
  imports: [TypeOrmModule.forFeature([Job]), BrowserModule, SettingsModule, GatewaysModule],
  providers: [LinkedInJobsService, LinkedInHiringService, LinkedInNotificationsService, LinkedInProfileService, LinkedInSavedJobsService, LinkedInFeedService],
  controllers: [LinkedInController],
  exports: [LinkedInJobsService, LinkedInHiringService, LinkedInNotificationsService, LinkedInProfileService, LinkedInSavedJobsService, LinkedInFeedService],
})
export class LinkedInModule {}
