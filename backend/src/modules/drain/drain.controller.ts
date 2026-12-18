import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DrainService, DrainLane, DRAIN_LANES } from './drain.service';

const laneList = (v: unknown): DrainLane[] | undefined => {
  if (v === undefined || v === null || v === 'all') return undefined;
  const arr = (Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim().toLowerCase()) as DrainLane[];
  const known = arr.filter((x) => DRAIN_LANES.includes(x));
  return known.length ? known : undefined;
};

@ApiTags('drain')
@Controller('drain')
export class DrainController {
  constructor(private readonly drain: DrainService) {}

  @Get('status')
  @ApiOperation({ summary: '"Finish everything": per-lane state (LinkedIn, Hirist, Job Search), live counts, what the next tick would drop, recent log' })
  status() {
    return this.drain.status();
  }

  @Get('preview')
  @ApiOperation({ summary: 'What a run would drop and queue for one lane right now, without doing it (lane=linkedin|hirist|jobsearch)' })
  preview(@Query('lane') lane?: string) {
    const l = (lane || 'linkedin').toLowerCase() as DrainLane;
    return this.drain.preview(DRAIN_LANES.includes(l) ? l : 'linkedin');
  }

  @Post('start')
  @ApiOperation({ summary: 'Start finishing: { lanes?: ["linkedin","hirist","jobsearch"] | "all", dailyApplyCap?: number } (the cap is persisted; raising it is the owner\'s explicit decision)' })
  start(@Body() body: { lanes?: DrainLane[] | string; dailyApplyCap?: number }) {
    return this.drain.start(laneList(body?.lanes), { dailyApplyCap: body?.dailyApplyCap });
  }

  @Post('stop')
  @ApiOperation({ summary: 'Stop finishing: { lanes?: [...] | "all" }' })
  stop(@Body() body: { lanes?: DrainLane[] | string }) {
    return this.drain.stop(laneList(body?.lanes));
  }
}
