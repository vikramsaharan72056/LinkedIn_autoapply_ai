import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Application } from '../../database/entities/application.entity';
import { Job } from '../../database/entities/job.entity';
import { EasyApplyService } from './easy-apply.service';
import { EasyApplyController } from './easy-apply.controller';
import { BrowserModule } from '../browser/browser.module';
import { LinkedInModule } from '../linkedin/linkedin.module';
import { AnswersModule } from '../answers/answers.module';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { AlertsModule } from '../alerts/alerts.module';
import { OutreachModule } from '../outreach/outreach.module';
import { HiristLinkModule } from '../hirist/hirist-link';

@Module({
  imports: [
    TypeOrmModule.forFeature([Application, Job]),
    BrowserModule,
    LinkedInModule,
    AnswersModule,
    SettingsModule,
    GatewaysModule,
    AlertsModule,
    OutreachModule,
    // Hirist: the local engine in one process, the Hirist worker over HTTP in the split setup.
    HiristLinkModule.forRole(),
  ],
  providers: [EasyApplyService],
  controllers: [EasyApplyController],
  exports: [EasyApplyService],
})
export class EasyApplyModule {}
