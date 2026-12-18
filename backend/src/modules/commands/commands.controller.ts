import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CommandService } from './command.service';

@ApiTags('commands')
@Controller('commands')
export class CommandsController {
  constructor(private readonly commands: CommandService) {}

  @Get('catalog')
  @ApiOperation({ summary: 'Every action the command bar understands, with examples and parameters' })
  catalog() {
    return this.commands.catalog();
  }

  @Get()
  @ApiOperation({ summary: 'Recent commands, newest first' })
  list(@Query('limit') limit?: string) {
    return this.commands.list(limit ? parseInt(limit, 10) : 20);
  }

  @Get('pending')
  @ApiOperation({ summary: "Outward actions waiting for the owner's confirmation" })
  pending() {
    return this.commands.pending();
  }

  @Post('interpret')
  @ApiOperation({ summary: 'Parse a sentence into an action and parameters without running it' })
  interpret(@Body() body: { text: string }) {
    return this.commands.interpret(body?.text || '');
  }

  @Post('run')
  @ApiOperation({ summary: 'Parse and run a sentence. Safe actions start at once; outward ones are parked as pending until confirmed on the board.' })
  run(@Body() body: { text: string; source?: 'board' | 'mcp' | 'api' }) {
    return this.commands.run(body?.text || '', body?.source || 'board');
  }

  @Post('action')
  @ApiOperation({ summary: 'Run a catalog action by id with explicit parameters (same confirmation rule)' })
  action(@Body() body: { actionId: string; params?: Record<string, any>; source?: 'board' | 'mcp' | 'api' }) {
    return this.commands.runAction(body.actionId, body.params || {}, { source: body.source || 'api' });
  }

  @Post(':id/confirm')
  @ApiOperation({ summary: "The owner's on-screen trigger for a pending outward action" })
  confirm(@Param('id') id: string) {
    return this.commands.confirm(id);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Drop a pending action' })
  reject(@Param('id') id: string) {
    return this.commands.reject(id);
  }
}
