import { Controller, Post, Body, Logger } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { JobProcessingService } from '../job-processing/job-processing.service';

export interface NotificationPayload {
  platform: string;
  title: string;
  text: string;
  url?: string;
  packageName?: string;
  timestamp: number;
}

@ApiTags('notification-ingestion')
@Controller('notify')
export class NotificationIngestionController {
  private readonly logger = new Logger(NotificationIngestionController.name);

  constructor(private readonly jobProcessingService: JobProcessingService) {}

  @Post('job')
  @ApiOperation({ summary: 'Receive job notification from Android app' })
  async receiveNotification(@Body() payload: NotificationPayload) {
    this.logger.log(
      `📱 Notification received from ${payload.platform}: "${payload.title}"`,
    );

    if (!payload.url) {
      this.logger.warn('No URL in notification — skipping');
      return { status: 'skipped', reason: 'No URL in notification' };
    }

    // Fire and forget — process async
    this.jobProcessingService.processJobUrl(payload.url).then((result) => {
      this.logger.log(
        `Job processing result for ${payload.url}: ${JSON.stringify(result)}`,
      );
    });

    return { status: 'processing', url: payload.url };
  }
}
