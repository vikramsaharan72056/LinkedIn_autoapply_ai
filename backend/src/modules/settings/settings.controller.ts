import { Controller, Get, Patch, Post, Body } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { SettingsService, AppSettings } from './settings.service';

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Get current settings (linkedinCookie is masked)' })
  getSettings() {
    return this.settingsService.getSettings();
  }

  @Patch()
  @ApiOperation({ summary: 'Partially update settings (deep merge)' })
  updateSettings(@Body() partial: Partial<AppSettings>) {
    return this.settingsService.updateSettings(partial);
  }

  @Post('reset')
  @ApiOperation({ summary: 'Reset all settings to defaults' })
  resetSettings() {
    return this.settingsService.resetSettings();
  }
}
