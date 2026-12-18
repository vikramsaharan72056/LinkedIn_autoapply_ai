import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { HiristJudgeService, HiristJudgeSettings } from './hirist-judge.service';

@ApiTags('hirist-judge')
@Controller('hirist-judge')
export class HiristJudgeController {
  constructor(private readonly judge: HiristJudgeService) {}

  @Get('status')
  @ApiOperation({ summary: 'The internal Hirist judge: settings, the standing resume and its verification, how many jobs wait, totals, last run' })
  status() {
    return this.judge.status();
  }

  @Post('settings')
  @ApiOperation({ summary: 'Update the judge: { enabled?, resumeSource?, baseScore?, families?: { mern?: string[], pythonAi?: string[] } }' })
  update(@Body() body: Partial<HiristJudgeSettings>) {
    return this.judge.update(body || {});
  }

  @Post('verify-resume')
  @ApiOperation({ summary: "The owner's one-time check of the standing Hirist resume: { verified: true|false }. Verified unlocks every judged application at once." })
  verify(@Body() body: { verified?: boolean }) {
    return this.judge.verifyResume(body?.verified !== false);
  }

  @Post('run')
  @ApiOperation({ summary: 'Judge every waiting Hirist job now (in scope => application with the standing resume; out of scope => dropped); rejudge=1 also re-evaluates earlier internal verdicts whose application has not gone out' })
  run(@Query('rejudge') rejudge?: string) {
    return this.judge.run({ rejudge: rejudge === '1' || rejudge === 'true' });
  }

  @Post('test')
  @ApiOperation({ summary: 'Dry run of the rules on a title and description: { title, jdText } (changes nothing)' })
  test(@Body() body: { title?: string; jdText?: string }) {
    return this.judge.judge(body?.title || '', body?.jdText || '');
  }
}
