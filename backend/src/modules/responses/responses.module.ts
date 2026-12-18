import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Application } from '../../database/entities/application.entity';
import { ApplicationResponse } from '../../database/entities/application-response.entity';
import { Job } from '../../database/entities/job.entity';
import { AlertsModule } from '../alerts/alerts.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { ResponsesService } from './responses.service';
import { ResponsesController } from './responses.controller';

@Module({
  imports: [TypeOrmModule.forFeature([ApplicationResponse, Application, Job]), AlertsModule, GatewaysModule],
  providers: [ResponsesService],
  controllers: [ResponsesController],
  exports: [ResponsesService],
})
export class ResponsesModule {}
