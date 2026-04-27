import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FollowUp } from '../../database/entities/follow-up.entity';
import { Application } from '../../database/entities/application.entity';
import { FollowUpService } from './follow-up.service';
import { FollowUpController } from './follow-up.controller';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [TypeOrmModule.forFeature([FollowUp, Application]), AiModule],
  providers: [FollowUpService],
  controllers: [FollowUpController],
  exports: [FollowUpService],
})
export class FollowUpModule {}
