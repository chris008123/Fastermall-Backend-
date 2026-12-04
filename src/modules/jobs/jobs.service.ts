import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

// The background clean-up jobs (unpaid orders, unpaid laundry, partner
// deletions, partners gone offline) run on timers inside the web server. On a
// hosting plan that sleeps when idle, the timers stop, so:
// - every job runs once shortly after the server starts (a sleeping server is
//   restarted when it wakes up), and
// - POST /internal/jobs/run lets an outside scheduler run them, which also
//   keeps the server awake.
// Each job listens for JOBS_RUN_EVENT; see the @OnEvent handlers.
export const JOBS_RUN_EVENT = 'jobs.run';
const STARTUP_DELAY_MS = 15 * 1000;

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  private startupTimer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly events: EventEmitter2) {}

  onApplicationBootstrap() {
    this.startupTimer = setTimeout(() => void this.runAll('startup'), STARTUP_DELAY_MS);
    this.startupTimer.unref();
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
  }

  /** Runs every clean-up job once. Overlapping calls are skipped. */
  async runAll(trigger: string): Promise<{ ran: boolean; jobs: number }> {
    if (this.running) return { ran: false, jobs: 0 };
    this.running = true;
    try {
      const results = await this.events.emitAsync(JOBS_RUN_EVENT);
      this.logger.log(`Clean-up jobs run (${trigger}): ${results.length} job(s)`);
      return { ran: true, jobs: results.length };
    } catch (error) {
      this.logger.error(`Clean-up jobs failed (${trigger}): ${(error as Error).message}`);
      return { ran: true, jobs: 0 };
    } finally {
      this.running = false;
    }
  }
}
