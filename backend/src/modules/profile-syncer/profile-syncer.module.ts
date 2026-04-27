import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Profile } from '../../database/entities/profile.entity';
import { ProfileSyncerService } from './profile-syncer.service';
import { ProfileSyncerController } from './profile-syncer.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Profile])],
  providers: [ProfileSyncerService],
  controllers: [ProfileSyncerController],
  exports: [ProfileSyncerService],
})
export class ProfileSyncerModule {}
