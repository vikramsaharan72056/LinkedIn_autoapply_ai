import { Controller, Get, Post, Body } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { ProfileSyncerService } from './profile-syncer.service';

@ApiTags('profile')
@Controller('profile')
export class ProfileSyncerController {
  constructor(private readonly profileSyncerService: ProfileSyncerService) {}

  @Get('github')
  @ApiOperation({ summary: 'Get GitHub profile' })
  getGitHubProfile() {
    return this.profileSyncerService.getLinkedInProfile();
  }

  @Post('github/sync')
  @ApiOperation({ summary: 'Sync GitHub profile' })
  syncGitHub() {
    return this.profileSyncerService.syncGitHub();
  }

  @Post('linkedin')
  @ApiOperation({ summary: 'Update LinkedIn profile data manually' })
  updateLinkedIn(
    @Body()
    body: {
      skills: string[];
      experience: any[];
      projects: any[];
      education: any[];
      summary: string;
      resumeText: string;
    },
  ) {
    return this.profileSyncerService.updateLinkedInProfile(body);
  }

  @Get('resume')
  @ApiOperation({ summary: 'Get combined master resume text' })
  getMasterResume() {
    return this.profileSyncerService.buildMasterResumeText();
  }
}
