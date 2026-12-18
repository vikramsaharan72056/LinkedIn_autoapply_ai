import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PostsService } from './posts.service';
import { humanize, detect, renderPanel } from './humanize';

@ApiTags('posts')
@Controller('posts')
export class PostsController {
  constructor(private readonly posts: PostsService) {}

  @Get('today')
  @ApiOperation({ summary: "Today's post (draft, approved, published...)" })
  today() {
    return { today: this.posts.today(), date: PostsService.localDate() };
  }

  @Get()
  @ApiOperation({ summary: 'Post history, newest first' })
  list(@Query('limit') limit?: string) {
    return this.posts.list(limit ? parseInt(limit, 10) : 30);
  }

  @Get('brief')
  @ApiOperation({ summary: 'Everything the writer (Claude Desktop) needs for today: voice, facts, hooks, rules' })
  brief() {
    return this.posts.brief();
  }

  @Post('draft-local')
  @ApiOperation({ summary: "Write today's draft with the local model on this laptop (never publishes)" })
  draftLocal() {
    return this.posts.draftLocal();
  }

  @Post('submit')
  @ApiOperation({ summary: 'Store a draft written by Claude Desktop: humanized, scored, awaiting approval' })
  submit(@Body() body: { text: string; type?: string; hookId?: number; hookName?: string; firstComment?: string; notes?: string }) {
    return this.posts.submit(body);
  }

  @Post('humanize')
  @ApiOperation({ summary: 'Clean and score any text (no storage)' })
  humanizeText(@Body() body: { text: string }) {
    const h = humanize(body.text || '');
    const d = detect(h.text);
    return { text: h.text, changes: h.changes, flags: h.flags, score: d, panel: renderPanel(d) };
  }

  @Post(':id/rescore')
  @ApiOperation({ summary: 'Re-clean and re-score edited text on the board' })
  rescore(@Param('id') id: string, @Body() body: { text: string }) {
    return this.posts.rescore(id, body.text || '');
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'One tap: publish the post through the LinkedIn app' })
  approve(@Param('id') id: string, @Body() body: { text?: string }) {
    return this.posts.approve(id, body?.text);
  }

  @Post(':id/regenerate-image')
  @ApiOperation({ summary: 'Re-render the card image from the current text' })
  regenerateImage(@Param('id') id: string) {
    return this.posts.regenerateCard(id);
  }

  @Post(':id/mark-published')
  @ApiOperation({ summary: 'The owner saw the post in the feed although the composer never confirmed: record it as published' })
  markPublished(@Param('id') id: string) {
    return this.posts.markPublished(id);
  }

  @Post(':id/skip')
  @ApiOperation({ summary: "Skip today's post" })
  skip(@Param('id') id: string) {
    return this.posts.skip(id);
  }

  @Get('debug-composer')
  @ApiOperation({ summary: 'Diagnostics: open and describe the share box without posting (attach=1 also tests the image upload, then discards)' })
  debugComposer(@Query('attach') attach?: string) {
    return this.posts.debugComposer(attach === '1');
  }
}
