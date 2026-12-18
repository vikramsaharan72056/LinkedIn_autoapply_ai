import {
  Controller,
  Get,
  Patch,
  Post,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { FollowUpService } from './follow-up.service';
import { FollowUpStatus } from '../../database/entities/follow-up.entity';

@ApiTags('follow-ups')
@Controller('follow-ups')
export class FollowUpController {
  constructor(private readonly followUpService: FollowUpService) {}

  @Get()
  @ApiOperation({
    summary: 'Get all follow-ups with pagination and optional status filter',
  })
  @ApiQuery({ name: 'status', required: false, enum: FollowUpStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAll(
    @Query() query: { status?: FollowUpStatus; page?: number; limit?: number },
  ) {
    return this.followUpService.findAll(query);
  }

  @Get('pending')
  @ApiOperation({ summary: 'Get all PENDING follow-ups' })
  findPending() {
    return this.followUpService.findPending();
  }

  @Get('stats')
  @ApiOperation({ summary: 'Get follow-up statistics' })
  getStats() {
    return this.followUpService.getStats();
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update follow-up status' })
  updateStatus(
    @Param('id') id: string,
    @Body('status') status: FollowUpStatus,
  ) {
    return this.followUpService.updateStatus(id, status);
  }

  @Post('trigger')
  @ApiOperation({ summary: 'Manually trigger the follow-up cron job now' })
  async trigger() {
    await this.followUpService.scheduleFollowUps();
    return { triggered: true, message: 'Follow-up scheduling completed' };
  }
}
