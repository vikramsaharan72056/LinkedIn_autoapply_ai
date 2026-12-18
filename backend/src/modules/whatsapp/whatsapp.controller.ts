import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppJobsService, WhatsAppLeadStatus } from './whatsapp-jobs.service';

@ApiTags('whatsapp')
@Controller('whatsapp')
export class WhatsAppController {
  constructor(
    private readonly whatsapp: WhatsAppService,
    private readonly jobs: WhatsAppJobsService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Link state (not_linked | connecting | qr | connected | logged_out), the QR image while linking, counts' })
  status() {
    return this.whatsapp.status();
  }

  @Post('connect')
  @ApiOperation({ summary: 'Link the owner\'s WhatsApp as a read-only device (scan the QR from status) or resume the session' })
  connect() {
    return this.whatsapp.connect();
  }

  @Post('logout')
  @ApiOperation({ summary: 'Unlink this device and forget the session' })
  logout() {
    return this.whatsapp.logout();
  }

  @Get('chats')
  @ApiOperation({ summary: 'Chats and groups seen on the account (q= filters by name); selected ones first' })
  chats(@Query('q') q?: string) {
    return this.whatsapp.listChats(q || '');
  }

  @Post('chats/:jid/select')
  @ApiOperation({ summary: 'Read this chat: { selected: true | false }. Unselecting deletes its stored messages' })
  select(@Param('jid') jid: string, @Body() body: { selected?: boolean }) {
    return this.whatsapp.select(jid, body?.selected !== false);
  }

  @Get('leads')
  @ApiOperation({ summary: 'Job posts read from the selected chats, newest first (status=new|imported|applied|dismissed, fit=1 for in-scope only)' })
  leads(@Query('status') status?: string, @Query('fit') fit?: string) {
    return { summary: this.jobs.summary(), leads: this.jobs.list({ status: status || undefined, inScope: fit === '1' || fit === 'true' }) };
  }

  @Post('leads/rebuild')
  @ApiOperation({ summary: 'Re-judge every job post and re-read all stored messages' })
  rebuildLeads() {
    return this.jobs.rebuild();
  }

  @Post('leads/:id/status')
  @ApiOperation({ summary: 'Mark a job post: { status: applied | dismissed | new }' })
  leadStatus(@Param('id') id: string, @Body() body: { status: WhatsAppLeadStatus }) {
    if (!['new', 'imported', 'applied', 'dismissed'].includes(body?.status)) throw new BadRequestException('status must be new, imported, applied or dismissed');
    return this.jobs.setStatus(id, body.status);
  }

  @Get('messages')
  @ApiOperation({ summary: 'Stored messages from selected chats, newest first (jid=, hiring=1, q=, limit=)' })
  messages(@Query('jid') jid?: string, @Query('hiring') hiring?: string, @Query('q') q?: string, @Query('limit') limit?: string) {
    return this.whatsapp.listMessages({ jid: jid || undefined, hiringOnly: hiring === '1' || hiring === 'true', q, limit: limit ? parseInt(limit, 10) : undefined });
  }
}
