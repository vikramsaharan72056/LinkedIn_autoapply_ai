import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Application } from '../../database/entities/application.entity';
import { Profile } from '../../database/entities/profile.entity';
import { ApplyEngineService } from './apply-engine.service';

@Module({
  imports: [TypeOrmModule.forFeature([Application, Profile])],
  providers: [ApplyEngineService],
  exports: [ApplyEngineService],
})
export class ApplyEngineModule {}
