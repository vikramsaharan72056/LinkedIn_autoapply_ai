import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from '../../database/entities/job.entity';
import { Application } from '../../database/entities/application.entity';
import { OutreachService } from './outreach.service';
import { OutreachController } from './outreach.controller';
import { BrowserModule } from '../browser/browser.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [TypeOrmModule.forFeature([Job, Application]), BrowserModule, GatewaysModule, SettingsModule],
  providers: [OutreachService],
  controllers: [OutreachController],
  exports: [OutreachService],
})
export class OutreachModule {}
