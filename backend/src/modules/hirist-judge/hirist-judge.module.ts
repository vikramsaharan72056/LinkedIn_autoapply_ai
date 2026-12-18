import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { GatewaysModule } from '../../gateways/gateways.module';
import { HiristJudgeService } from './hirist-judge.service';
import { HiristJudgeController } from './hirist-judge.controller';

/** The internal, rules-based judge for Hirist jobs (no Claude Desktop, one standing resume). Core process only. */
@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), GatewaysModule],
  providers: [HiristJudgeService],
  controllers: [HiristJudgeController],
  exports: [HiristJudgeService],
})
export class HiristJudgeModule {}
