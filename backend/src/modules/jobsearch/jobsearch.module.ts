import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { JobSearchService } from './jobsearch.service';
import { JobSearchController } from './jobsearch.controller';

/** The vendored ai-job-search framework (Claude Code workspace under <repo>/jobsearch) as a parallel track. */
@Module({
  imports: [SettingsModule, GatewaysModule],
  providers: [JobSearchService],
  controllers: [JobSearchController],
  exports: [JobSearchService],
})
export class JobSearchModule {}
