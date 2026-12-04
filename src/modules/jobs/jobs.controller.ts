import { Controller, Headers, HttpCode, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';
import { JobsService } from './jobs.service';

const digest = (value: string) => createHash('sha256').update(value).digest();

// For an outside scheduler (cron-job.org, Render Cron, GitHub Actions...):
// POST /internal/jobs/run with header `x-cron-secret: <CRON_SECRET>`, every
// 5 minutes. Without CRON_SECRET set, the route does not exist (404).
@Controller('internal/jobs')
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly config: ConfigService,
  ) {}

  @Post('run')
  @HttpCode(200)
  async run(@Headers('x-cron-secret') secret?: string) {
    const expected = this.config.get<string>('jobs.cronSecret');
    if (!expected) throw new NotFoundException();
    if (!secret || !timingSafeEqual(digest(secret), digest(expected))) {
      throw new UnauthorizedException('Wrong or missing x-cron-secret');
    }
    return this.jobs.runAll('scheduler');
  }
}
