import { Body, Controller, Delete, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as fs from 'fs';
import * as path from 'path';
import { PushService } from './push.service';
import { SettingsService } from '../settings/settings.service';
import { lanAddresses } from '../../common/network';

@ApiTags('push')
@Controller('push')
export class PushController {
  constructor(
    private readonly push: PushService,
    private readonly settings: SettingsService,
  ) {}

  @Post('register')
  @ApiOperation({ summary: "Register a phone's push token (Firebase device token or Expo push token) so owner alerts reach it" })
  register(@Body() body: { token: string; platform?: string; kind?: 'fcm' | 'expo' }) {
    if (!body?.token) throw new Error('token is required');
    return this.push.register(body.token, body.platform || 'android', body.kind);
  }

  @Get('status')
  @ApiOperation({ summary: 'Push transport status: Firebase configured?, registered phones' })
  status() {
    return this.push.status();
  }

  @Get('devices')
  @ApiOperation({ summary: 'Registered phones' })
  devices() {
    return this.push.list();
  }

  @Delete('devices')
  @ApiOperation({ summary: 'Forget a phone' })
  remove(@Query('token') token: string) {
    this.push.remove(token);
    return { ok: true };
  }

  @Post('test')
  @ApiOperation({ summary: 'Send a test push to every registered phone (alarm: true uses the attention channel)' })
  test(@Body() body: { text?: string; alarm?: boolean }) {
    const alarm = !!body?.alarm;
    return this.push.send(alarm ? 'AutoApply needs you' : 'AutoApply test', body?.text || (alarm ? 'Test alarm. Press I\'m here on the Apply page to stop it.' : 'If you can read this, phone alerts work.'), { kind: 'test' }, { channelId: alarm ? 'attention' : 'autoapply', tag: alarm ? 'alert-test' : undefined });
  }

  @Get('connection-info')
  @ApiOperation({ summary: 'What the phone needs: LAN addresses, port, API token, APK download URL (board only; loopback)' })
  connectionInfo() {
    const port = Number(process.env.PORT || 3000);
    const lan = lanAddresses();
    const apk = path.resolve(process.cwd(), 'generated', 'apk', 'autoapply.apk');
    const apkStat = fs.existsSync(apk) ? fs.statSync(apk) : null;
    return {
      lan,
      port,
      token: this.settings.getRaw().security?.apiToken || '',
      urls: lan.map((ip) => `http://${ip}:${port}`),
      apk: apkStat ? { url: `/generated/apk/autoapply.apk`, sizeMb: Math.round((apkStat.size / 1024 / 1024) * 10) / 10, builtAt: apkStat.mtime.toISOString() } : null,
      devices: this.push.list().length,
      fcm: { configured: this.push.status().fcmConfigured, projectId: this.push.status().projectId, serviceAccountPath: this.push.status().serviceAccountPath },
      alertTarget: this.settings.getRaw().alerts?.target || 'pc',
    };
  }
}
