import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ContractsService, ContractsSettings } from './contracts.service';

@ApiTags('contracts')
@Controller('contracts')
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Get()
  @ApiOperation({ summary: 'Contract leads, best first (status=new|shortlisted|applied|interview|won|lost|skipped|all, q=search)' })
  list(@Query('status') status?: string, @Query('q') q?: string, @Query('all') all?: string) {
    return this.contracts.list({ status, q, all: all === '1' });
  }

  @Get('status')
  @ApiOperation({ summary: 'Counts by status, last hunt and settings' })
  async status() {
    return { ...(await this.contracts.counts()), settings: this.contracts.settings() };
  }

  @Get('templates')
  @ApiOperation({ summary: 'Proposals, resume variants and playbooks from the Google Jobs kit' })
  templates() {
    return this.contracts.templates();
  }

  @Post('hunt')
  @ApiOperation({ summary: 'Hunt Himalayas (contract and full-time remote), Hacker News and XING now' })
  async hunt() {
    return { summary: await this.contracts.hunt(true) };
  }

  @Post('hunt/xing')
  @ApiOperation({ summary: 'Read XING now (runs in the background, several minutes; see /contracts/status)' })
  huntXing() {
    void this.contracts.huntXing().catch(() => undefined);
    return { started: true };
  }

  @Post('rejudge')
  @ApiOperation({ summary: 'Judge every new / skipped lead again with the current rules' })
  rejudge() {
    return this.contracts.rejudge();
  }

  @Post('import')
  @ApiOperation({ summary: 'Import the Google Jobs live-leads file again (existing leads are kept)' })
  import() {
    return this.contracts.importKit();
  }

  @Post()
  @ApiOperation({ summary: 'Add a lead by hand (Upwork, a referral...)' })
  add(@Body() body: { company: string; title: string; url: string; pay?: string; eligibility?: string; description?: string }) {
    if (!body?.title || !body?.company) throw new BadRequestException('company and title are required');
    return this.contracts.add(body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a lead: status, notes, followUpAt, resumeVariant, applyUrl' })
  patch(@Param('id') id: string, @Body() body: any) {
    return this.contracts.patch(id, body || {});
  }

  @Post(':id/engine')
  @ApiOperation({ summary: 'Send the lead to the employer-site apply engine (review-first rule applies)' })
  async engine(@Param('id') id: string) {
    try {
      return await this.contracts.sendToEngine(id);
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
  }

  @Post('settings')
  @ApiOperation({ summary: 'Update hunt settings' })
  settings(@Body() body: Partial<ContractsSettings>) {
    return this.contracts.update(body || {});
  }
}
