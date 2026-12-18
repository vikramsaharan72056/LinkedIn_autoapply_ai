import { Module } from '@nestjs/common';
import { AnswerService } from './answer.service';
import { AnswersController } from './answers.controller';
import { SettingsModule } from '../settings/settings.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [SettingsModule, AiModule],
  providers: [AnswerService],
  controllers: [AnswersController],
  exports: [AnswerService],
})
export class AnswersModule {}
