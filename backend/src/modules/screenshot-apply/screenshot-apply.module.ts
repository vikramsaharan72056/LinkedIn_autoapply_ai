import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { LinkedInModule } from '../linkedin/linkedin.module';
import { BrowserModule } from '../browser/browser.module';
import { AiModule } from '../ai/ai.module';
import { AlertsModule } from '../alerts/alerts.module';
import { AssessmentModule } from '../assessment/assessment.module';
import { LocalJudgeModule } from '../local-judge/local-judge.module';
import { EasyApplyModule } from '../easy-apply/easy-apply.module';
import { OutreachModule } from '../outreach/outreach.module';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { ScreenshotApplyService } from './screenshot-apply.service';
import { ScreenshotApplyController } from './screenshot-apply.controller';

/** Owner rule 2026-12-28: jobs shared to his own WhatsApp chat are found on LinkedIn and applied without judging. */
@Module({
  imports: [OutreachModule, TypeOrmModule.forFeature([Job, Application]), WhatsAppModule, LinkedInModule, BrowserModule, AiModule, AlertsModule, AssessmentModule, LocalJudgeModule, EasyApplyModule, SettingsModule, GatewaysModule],
  controllers: [ScreenshotApplyController],
  providers: [ScreenshotApplyService],
})
export class ScreenshotApplyModule {}
