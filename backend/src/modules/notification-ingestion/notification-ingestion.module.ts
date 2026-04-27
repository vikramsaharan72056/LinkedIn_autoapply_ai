import { Module } from '@nestjs/common';
import { NotificationIngestionController } from './notification-ingestion.controller';
import { JobProcessingModule } from '../job-processing/job-processing.module';

@Module({
  imports: [JobProcessingModule],
  controllers: [NotificationIngestionController],
})
export class NotificationIngestionModule {}
