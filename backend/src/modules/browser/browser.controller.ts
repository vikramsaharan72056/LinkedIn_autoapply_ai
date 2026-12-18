import { Controller, Get, Post } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { BrowserService } from './browser.service';

@ApiTags('browser')
@Controller('browser')
export class BrowserController {
  constructor(private readonly browserService: BrowserService) {}

  @Get('status')
  @ApiOperation({ summary: 'Chrome CDP connection status and the LinkedIn tab found' })
  status() {
    return this.browserService.status();
  }

  @Post('connect')
  @ApiOperation({ summary: 'Connect to the running Chrome (idempotent)' })
  async connect() {
    await this.browserService.connect();
    return this.browserService.status();
  }

  @Post('disconnect')
  @ApiOperation({ summary: 'Detach from Chrome (does not close your windows)' })
  async disconnect() {
    await this.browserService.disconnect();
    return { connected: false };
  }
}
