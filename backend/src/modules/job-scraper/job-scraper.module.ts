import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { JobScraperService } from './job-scraper.service';

@Module({
  imports: [TypeOrmModule.forFeature([Job])],
  providers: [JobScraperService],
  exports: [JobScraperService],
})
export class JobScraperModule {}
