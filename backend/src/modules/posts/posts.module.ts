import { AiModule } from '../ai/ai.module';
import { Module } from '@nestjs/common';
import { PostsService } from './posts.service';
import { PostsController } from './posts.controller';
import { SettingsModule } from '../settings/settings.module';
import { GatewaysModule } from '../../gateways/gateways.module';
import { BrowserModule } from '../browser/browser.module';
import { AlertsModule } from '../alerts/alerts.module';

@Module({
  imports: [SettingsModule, GatewaysModule, BrowserModule, AlertsModule, AiModule],
  providers: [PostsService],
  controllers: [PostsController],
  exports: [PostsService],
})
export class PostsModule {}
