import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { GatewaysModule } from '../../gateways/gateways.module';
import { AnswersModule } from '../answers/answers.module';
import { AssessmentModule } from '../assessment/assessment.module';
import { LocalJudgeModule } from '../local-judge/local-judge.module';
import { SettingsModule } from '../settings/settings.module';
import { AlertsModule } from '../alerts/alerts.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { ExternalApplyService } from './external-apply.service';
import { ExternalApplyController } from './external-apply.controller';

/** Applies to WhatsApp job posts on the employer's own form (Ashby, Greenhouse, Wellfound, ...). Core process only. */
@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), GatewaysModule, AnswersModule, AssessmentModule, LocalJudgeModule, SettingsModule, AlertsModule, WhatsAppModule],
  providers: [ExternalApplyService],
  controllers: [ExternalApplyController],
  exports: [ExternalApplyService],
})
export class ExternalApplyModule {}
