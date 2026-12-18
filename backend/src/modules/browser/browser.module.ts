import { Module } from '@nestjs/common';
import { BrowserService } from './browser.service';
import { BrowserController } from './browser.controller';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [SettingsModule],
  providers: [BrowserService],
  controllers: [BrowserController],
  exports: [BrowserService],
})
export class BrowserModule {}
