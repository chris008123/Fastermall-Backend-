import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JobsController } from './jobs.controller';
import { JOBS_RUN_EVENT, JobsService } from './jobs.service';

describe('JobsService.runAll', () => {
  it('runs every clean-up job once and reports how many ran', async () => {
    const events = { emitAsync: jest.fn().mockResolvedValue([3, 0, 1, undefined]) };
    const svc = new JobsService(events as any);
    await expect(svc.runAll('test')).resolves.toEqual({ ran: true, jobs: 4 });
    expect(events.emitAsync).toHaveBeenCalledWith(JOBS_RUN_EVENT);
  });

  it('skips a run that overlaps one already going', async () => {
    let finish!: (v: unknown[]) => void;
    const events = { emitAsync: jest.fn(() => new Promise<unknown[]>((r) => (finish = r))) };
    const svc = new JobsService(events as any);
    const first = svc.runAll('a');
    await expect(svc.runAll('b')).resolves.toEqual({ ran: false, jobs: 0 });
    finish([1]);
    await expect(first).resolves.toEqual({ ran: true, jobs: 1 });
    expect(events.emitAsync).toHaveBeenCalledTimes(1);
  });

  it('never throws when a job fails', async () => {
    const svc = new JobsService({ emitAsync: jest.fn().mockRejectedValue(new Error('db down')) } as any);
    await expect(svc.runAll('test')).resolves.toEqual({ ran: true, jobs: 0 });
  });
});

describe('JobsController (POST /internal/jobs/run)', () => {
  const make = (secret?: string) => {
    const jobs = { runAll: jest.fn().mockResolvedValue({ ran: true, jobs: 4 }) };
    const ctrl = new JobsController(jobs as any, { get: jest.fn(() => secret) } as any);
    return { ctrl, jobs };
  };

  it('runs the jobs with the right secret', async () => {
    const { ctrl, jobs } = make('s3cret-value');
    await expect(ctrl.run('s3cret-value')).resolves.toEqual({ ran: true, jobs: 4 });
    expect(jobs.runAll).toHaveBeenCalledWith('scheduler');
  });

  it('refuses a wrong or missing secret', async () => {
    const { ctrl, jobs } = make('s3cret-value');
    await expect(ctrl.run('guess')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(ctrl.run(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jobs.runAll).not.toHaveBeenCalled();
  });

  it('does not exist when CRON_SECRET is not set', async () => {
    const { ctrl } = make(undefined);
    await expect(ctrl.run('anything')).rejects.toBeInstanceOf(NotFoundException);
  });
});
