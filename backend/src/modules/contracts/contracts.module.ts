import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ContractLead } from '../../database/entities/contract-lead.entity';
import { HiristJudgeModule } from '../hirist-judge/hirist-judge.module';
import { ExternalApplyModule } from '../external-apply/external-apply.module';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';

/** Contracts board: the "Google Jobs" client-hunting kit merged into AutoApply (2026-11-10). */
@Module({
  imports: [TypeOrmModule.forFeature([ContractLead]), HiristJudgeModule, ExternalApplyModule],
  controllers: [ContractsController],
  providers: [ContractsService],
  exports: [ContractsService],
})
export class ContractsModule {}
