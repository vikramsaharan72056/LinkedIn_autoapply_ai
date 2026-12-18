import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { GatewaysModule } from '../../gateways/gateways.module';
import { SessionModule } from '../session/session.module';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { EasyApplyModule } from '../easy-apply/easy-apply.module';
import { LinkedInModule } from '../linkedin/linkedin.module';
import { EmailAlertsModule } from '../email-alerts/email-alerts.module';
import { OutreachModule } from '../outreach/outreach.module';
import { PostsModule } from '../posts/posts.module';
import { AlertsModule } from '../alerts/alerts.module';
import { SettingsModule } from '../settings/settings.module';
import { AssessmentModule } from '../assessment/assessment.module';
import { DrainModule } from '../drain/drain.module';
import { CommandService } from './command.service';
import { CommandsController } from './commands.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Job, Application]),
    GatewaysModule,
    SessionModule,
    AutopilotModule,
    EasyApplyModule,
    LinkedInModule,
    EmailAlertsModule,
    OutreachModule,
    PostsModule,
    AlertsModule,
    SettingsModule,
    AssessmentModule,
    DrainModule,
  ],
  providers: [CommandService],
  controllers: [CommandsController],
  exports: [CommandService],
})
export class CommandsModule {}
