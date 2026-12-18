import { Controller, Get, Post, Delete, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { AnswerService } from './answer.service';

@ApiTags('answers')
@Controller('answers')
export class AnswersController {
  constructor(private readonly answerService: AnswerService) {}

  @Get('bank')
  @ApiOperation({ summary: 'List the persistent answer bank' })
  list() {
    return this.answerService.listBank();
  }

  @Post('bank')
  @ApiOperation({ summary: 'Add or override an answer (user-authored answers win)' })
  upsert(@Body() body: { question: string; answer: string; options?: string[] }) {
    this.answerService.remember(body.question, body.answer, 'user', { options: body.options });
    return { ok: true };
  }

  @Post('bank/unanswered')
  @ApiOperation({ summary: 'Record a question that still needs an answer (shown on the Profile page)' })
  unanswered(@Body() body: { question: string; options?: string[] }) {
    this.answerService.rememberUnanswered(body.question, body.options);
    return { ok: true };
  }

  @Delete('bank')
  @ApiOperation({ summary: 'Remove an answer from the bank' })
  remove(@Query('question') question: string) {
    this.answerService.forget(question);
    return { ok: true };
  }
}
