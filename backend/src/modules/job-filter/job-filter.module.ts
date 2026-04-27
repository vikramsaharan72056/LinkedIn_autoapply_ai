import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { JobFilterService } from './job-filter.service';

@Module({
  imports: [TypeOrmModule.forFeature([Job])],
  providers: [JobFilterService],
  exports: [JobFilterService],
})
export class JobFilterModule {}
