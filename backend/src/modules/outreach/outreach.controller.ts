import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { OutreachService, OutreachContact } from './outreach.service';

@ApiTags('outreach')
@Controller('outreach')
export class OutreachController {
  constructor(private readonly outreach: OutreachService) {}

  @Get()
  @ApiOperation({ summary: 'All HR outreach records, newest first' })
  list() {
    return this.outreach.list();
  }

  @Get('find')
  @ApiOperation({ summary: 'Records for a person by name (q=Bibi Hajeera matches the stored "Bibi H."), company or title' })
  find(@Query('q') q: string) {
    return this.outreach.find(q || '');
  }

  @Get('job/:jobId')
  @ApiOperation({ summary: 'Outreach record for one job' })
  forJob(@Param('jobId') jobId: string) {
    return { record: this.outreach.forJob(jobId) };
  }

  @Post('job/:jobId/prepare')
  @ApiOperation({ summary: 'Find the HR contact and draft the ~100-word message (never sends)' })
  prepare(@Param('jobId') jobId: string, @Body() body: { search?: boolean }) {
    return this.outreach.prepare(jobId, { search: !!body?.search });
  }

  @Post('job/:jobId/contact')
  @ApiOperation({ summary: 'Pick a contact (or null to clear)' })
  contact(@Param('jobId') jobId: string, @Body() body: { contact: OutreachContact | null }) {
    return this.outreach.setContact(jobId, body?.contact ?? null);
  }

  @Post('job/:jobId/message')
  @ApiOperation({ summary: 'Save an edited message (humanized)' })
  message(@Param('jobId') jobId: string, @Body() body: { message: string }) {
    return this.outreach.setMessage(jobId, body?.message || '');
  }

  @Post('job/:jobId/send')
  @ApiOperation({ summary: "The owner's Send trigger: deliver through the LinkedIn app" })
  send(@Param('jobId') jobId: string, @Body() body: { message?: string }) {
    return this.outreach.send(jobId, body?.message);
  }

  @Post('job/:jobId/status')
  @ApiOperation({ summary: 'Correct a record by hand: { status: "sent" | "draft" | "skipped" | "failed", kind?: "message" | "connect_note" }' })
  setStatus(@Param('jobId') jobId: string, @Body() body: { status: 'sent' | 'draft' | 'skipped' | 'failed'; kind?: 'message' | 'connect_note' }) {
    return this.outreach.setStatus(jobId, body.status, body.kind);
  }

  @Post('job/:jobId/skip')
  @ApiOperation({ summary: 'Skip outreach for this job' })
  skip(@Param('jobId') jobId: string) {
    return this.outreach.skip(jobId);
  }

  @Post('job/:jobId/reply')
  @ApiOperation({ summary: "Record the contact's LinkedIn reply; when it names an email address, an email draft (resume attached) is prepared for the owner's Send" })
  reply(@Param('jobId') jobId: string, @Body() body: { text: string; source?: 'manual' | 'scan' }) {
    return this.outreach.recordReply(jobId, body?.text || '', body?.source || 'manual');
  }

  @Post('job/:jobId/email')
  @ApiOperation({ summary: 'Edit the drafted email: { to?, subject?, body?, attachments? }' })
  email(@Param('jobId') jobId: string, @Body() body: { to?: string; subject?: string; body?: string; attachments?: string[] }) {
    return this.outreach.setEmail(jobId, body || {});
  }

  @Get('job/:jobId/email/preview')
  @ApiOperation({ summary: 'The formal application email the current template would produce for this job (nothing saved or sent)' })
  previewEmail(@Param('jobId') jobId: string, @Query('to') to?: string) {
    return this.outreach.previewEmail(jobId, to || undefined);
  }

  @Get('job/:jobId/email/attachments')
  @ApiOperation({ summary: 'Files the owner can attach to the email (tailored PDF, master PDF)' })
  attachments(@Param('jobId') jobId: string) {
    return this.outreach.attachmentOptions(jobId);
  }

  @Post('job/:jobId/email/send')
  @ApiOperation({ summary: "The owner's Send trigger for the email: SMTP from the mailbox in backend/.env" })
  sendEmail(@Param('jobId') jobId: string) {
    return this.outreach.sendEmail(jobId);
  }

  @Post('connect-new')
  @ApiOperation({ summary: 'Send connection requests (no note) to every drafted HR contact not yet asked; capped per day' })
  connectNew(@Query('max') max?: string) {
    return this.outreach.connectNew({ max: max ? parseInt(max, 10) : undefined });
  }

  @Post('send-accepted')
  @ApiOperation({ summary: 'Send the drafted message to every HR contact who accepted the connection (what sessions do); capped per day' })
  sendAccepted(@Query('max') max?: string) {
    return this.outreach.sendAccepted({ max: max ? parseInt(max, 10) : undefined });
  }

  @Post('job/:jobId/connect')
  @ApiOperation({ summary: "The owner's Connect trigger: send a connection request to the contact (note taken from the message unless withNote=false)" })
  connect(@Param('jobId') jobId: string, @Body() body: { withNote?: boolean; note?: string }) {
    return this.outreach.connect(jobId, { withNote: body?.withNote, note: body?.note });
  }

  @Post('job/:jobId/connection/check')
  @ApiOperation({ summary: 'Open the profile and record whether the request is pending, accepted or gone (sends nothing)' })
  checkConnection(@Param('jobId') jobId: string) {
    return this.outreach.checkConnection(jobId);
  }

  @Post('connections/check')
  @ApiOperation({ summary: 'Re-check every pending connection request now (sends nothing)' })
  checkAllConnections(@Body() body: { maxProfiles?: number }) {
    return this.outreach.checkPendingConnections({ maxProfiles: body?.maxProfiles ?? 20, olderThanHours: 0 });
  }

  @Post('replies/check')
  @ApiOperation({ summary: "Read every sent contact's conversation in the LinkedIn app and record their replies (sends nothing; an email address in a reply drafts the email)" })
  checkReplies(@Body() body: { maxThreads?: number; jobIds?: string[] }) {
    return this.outreach.checkReplies({ maxThreads: body?.maxThreads ?? 20, olderThanHours: 0, jobIds: body?.jobIds });
  }

  @Get('debug-thread')
  @ApiOperation({ summary: "Diagnostics: the messages the thread reader sees in one contact's conversation (sends nothing)" })
  debugThread(@Query('jobId') jobId: string) {
    return this.outreach.debugThread(jobId);
  }

  @Get('debug-current')
  @ApiOperation({ summary: 'Diagnostics: describe the page the LinkedIn view is on right now (editors, their text, all visible buttons)' })
  debugCurrent() {
    return this.outreach.debugCurrent();
  }

  @Get('debug-connection')
  @ApiOperation({ summary: 'Diagnostics: what the connection-state reader sees on a profile (state, More menu items, top-card text); sends nothing' })
  debugConnection(@Query('url') url: string, @Query('name') name?: string, @Query('company') company?: string) {
    return this.outreach.debugConnection(url, name || '', company || '');
  }

  @Get('debug-connect-click')
  @ApiOperation({ summary: 'Diagnostics: click the Connect control the way the Connect trigger does and record what the app shows (dialog, note box, toast); presses no Send. Only for a contact the owner asked to connect with' })
  debugConnectClick(@Query('url') url: string, @Query('name') name?: string, @Query('company') company?: string, @Query('shot') shot?: string, @Query('mode') mode?: string) {
    return this.outreach.debugConnectClick(url, name || '', company || '', shot || undefined, mode === 'goto' || mode === 'enter' || mode === 'force' ? mode : 'click');
  }

  @Get('debug-profile')
  @ApiOperation({ summary: 'Diagnostics: open a profile and report Message/Connect availability (sends nothing)' })
  debug(@Query('url') url: string, @Query('type') type?: string) {
    return this.outreach.debugProfile(url, type === '1');
  }
}
