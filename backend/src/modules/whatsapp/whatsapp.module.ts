import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { GatewaysModule } from '../../gateways/gateways.module';
import { HiristJudgeModule } from '../hirist-judge/hirist-judge.module';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppJobsService } from './whatsapp-jobs.service';
import { WhatsAppController } from './whatsapp.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Job]), GatewaysModule, HiristJudgeModule],
  providers: [WhatsAppService, WhatsAppJobsService],
  controllers: [WhatsAppController],
  exports: [WhatsAppService, WhatsAppJobsService],
})
export class WhatsAppModule {}
