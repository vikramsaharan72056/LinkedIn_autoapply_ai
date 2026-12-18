import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Application } from '../../database/entities/application.entity';
import { Job } from '../../database/entities/job.entity';
import { JobProcessingService } from './job-processing.service';
import { JobProcessingController } from './job-processing.controller';
import { GatewaysModule } from '../../gateways/gateways.module';
import { QueuesModule } from '../queues/queues.module';

@Module({
  imports: [TypeOrmModule.forFeature([Application, Job]), GatewaysModule, QueuesModule],
  providers: [JobProcessingService],
  controllers: [JobProcessingController],
  exports: [JobProcessingService],
})
export class JobProcessingModule {}
