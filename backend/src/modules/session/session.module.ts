import { ContractsModule } from '../contracts/contracts.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { SessionService } from './session.service';
import { SessionController } from './session.controller';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { AlertsModule } from '../alerts/alerts.module';
import { EmailAlertsModule } from '../email-alerts/email-alerts.module';
import { LinkedInModule } from '../linkedin/linkedin.module';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { BrowserModule } from '../browser/browser.module';
import { EasyApplyModule } from '../easy-apply/easy-apply.module';
import { PostsModule } from '../posts/posts.module';
import { OutreachModule } from '../outreach/outreach.module';
import { HiristLinkModule } from '../hirist/hirist-link';
import { ResponsesModule } from '../responses/responses.module';
import { BriefingService } from './briefing.service';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Job, Application]),
    SettingsModule,
    GatewaysModule,
    ContractsModule,
    AlertsModule,
    EmailAlertsModule,
    LinkedInModule,
    HiristLinkModule.forRole(),
    AutopilotModule,
    BrowserModule,
    EasyApplyModule,
    PostsModule,
    OutreachModule,
    ResponsesModule,
    AiModule,
  ],
  providers: [SessionService, BriefingService],
  controllers: [SessionController],
  exports: [SessionService],
})
export class SessionModule {}
