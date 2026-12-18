import { Controller, Get, Patch, Post, Param, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { ApplicationsService } from './applications.service';
import { ApplicationStatus } from '../../database/entities/application.entity';
import { JobPlatform } from '../../database/entities/job.entity';

@ApiTags('applications')
@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get()
  @ApiOperation({ summary: 'Get all applications with filters' })
  @ApiQuery({ name: 'platform', required: false, enum: JobPlatform })
  @ApiQuery({ name: 'status', required: false, enum: ApplicationStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAll(@Query() query: any) {
    return this.applicationsService.findAll(query);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Get dashboard statistics' })
  getStats() {
    return this.applicationsService.getDashboardStats();
  }

  @Get('analytics')
  @ApiOperation({
    summary:
      'Get detailed analytics: weekly activity, top companies, success rate, platform breakdown',
  })
  getAnalytics() {
    return this.applicationsService.getAnalytics();
  }

  @Get('recent')
  @ApiOperation({ summary: 'Get recent applications' })
  getRecent(@Query('limit') limit?: number) {
    return this.applicationsService.getRecentApplications(limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get application by ID' })
  findOne(@Param('id') id: string) {
    return this.applicationsService.findOne(id);
  }

  @Post(':id/verify-resume')
  @ApiOperation({ summary: "Owner's check of the tailored resume: required before any submission (verified: false withdraws it)" })
  verifyResume(@Param('id') id: string, @Body('verified') verified?: boolean) {
    return this.applicationsService.verifyResume(id, verified !== false);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update application status' })
  updateStatus(
    @Param('id') id: string,
    @Body('status') status: ApplicationStatus,
    @Body('notes') notes?: string,
  ) {
    return this.applicationsService.updateStatus(id, status, notes);
  }
}
