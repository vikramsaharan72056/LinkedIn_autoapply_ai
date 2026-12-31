import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ScreenshotApplyService } from './screenshot-apply.service';

@ApiTags('screenshot-apply')
@Controller('screenshot-apply')
export class ScreenshotApplyController {
  constructor(private readonly service: ScreenshotApplyService) {}

  @Get('requests')
  @ApiOperation({ summary: 'Jobs the owner shared (WhatsApp self-chat screenshots or links), newest first, with their outcome' })
  list() {
    return this.service.list();
  }

  @Post('submit')
  @ApiOperation({
    summary:
      'Same as sending a screenshot to yourself on WhatsApp: imageBase64 and/or text with a LinkedIn job link. Not a job posting = image deleted; a job = applied with no judging. The phone app sends source "phone" + clientId.',
  })
  submit(@Body() body: { imageBase64?: string; text?: string; source?: 'phone' | 'manual'; clientId?: string }) {
    return this.service.submit(body || {});
  }

  @Post('requests/:id/retry')
  @ApiOperation({ summary: 'Run a shared job again (for example after logging in to LinkedIn)' })
  retry(@Param('id') id: string) {
    return this.service.retry(id);
  }
}
