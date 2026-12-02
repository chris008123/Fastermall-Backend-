import { ConflictException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { LaundryService } from './laundry.service';
import { UpdateLaundryStatusDto } from './dto/update-laundry-status.dto';

// Unpaid laundry orders expire like marketplace and food orders.
function setup(stale: { id: string }[] = [{ id: 'l1' }], flipped = 1) {
  const prisma: any = {
    laundryOrder: {
      findMany: jest.fn().mockResolvedValue(stale),
      updateMany: jest.fn().mockResolvedValue({ count: flipped }),
      findUnique: jest.fn().mockResolvedValue({ id: 'l1', customerId: 'c1', status: 'CANCELLED' }),
    },
  };
  const events = { emit: jest.fn() };
  const config = { get: jest.fn((k: string) => (k === 'orders.paymentTimeoutMinutes' ? 30 : undefined)) };
  const svc = new LaundryService(prisma, events as any, {} as any, undefined, config as any);
  return { svc, prisma, events };
}

describe('LaundryService.expireUnpaidOrders', () => {
  const now = new Date('2026-12-02T12:00:00Z');

  it('looks only at orders still waiting for pickup, with the 30-minute and 24-hour cut-offs', async () => {
    const { svc, prisma } = setup([]);
    await svc.expireUnpaidOrders(now);
    const where = prisma.laundryOrder.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('PICKUP_REQUESTED');
    expect(where.OR[0].createdAt.lt).toEqual(new Date('2026-12-02T11:30:00Z'));
    expect(where.OR[1].createdAt.lt).toEqual(new Date('2026-12-01T12:00:00Z'));
    // Paid and legacy cash orders are never matched.
    expect(JSON.stringify(where)).toContain('"method":{"not":"CASH"}');
  });

  it('cancels a stale order and tells the customer', async () => {
    const { svc, prisma, events } = setup();
    await expect(svc.expireUnpaidOrders(now)).resolves.toBe(1);
    expect(prisma.laundryOrder.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'l1', status: 'PICKUP_REQUESTED' },
      data: { status: 'CANCELLED' },
    });
    expect(events.emit).toHaveBeenCalledWith('laundry.status.updated', expect.objectContaining({ status: 'CANCELLED' }));
  });

  it('leaves an order alone if a payment landed at the same moment', async () => {
    const { svc, events } = setup([{ id: 'l1' }], 0);
    await expect(svc.expireUnpaidOrders(now)).resolves.toBe(0);
    expect(events.emit).not.toHaveBeenCalled();
  });
});

describe('laundry staff and cancelled orders', () => {
  it('staff cannot set CANCELLED themselves', async () => {
    const errors = await validate(plainToInstance(UpdateLaundryStatusDto, { status: 'CANCELLED' }));
    expect(errors).toHaveLength(1);
    expect(await validate(plainToInstance(UpdateLaundryStatusDto, { status: 'WASHING' }))).toHaveLength(0);
  });

  it('a cancelled order cannot be moved on', async () => {
    const prisma: any = {
      laundryOrder: { findUnique: jest.fn().mockResolvedValue({ id: 'l1', customerId: 'c1', status: 'CANCELLED', items: [] }), update: jest.fn() },
    };
    const svc = new LaundryService(prisma, { emit: jest.fn() } as any, {} as any);
    await expect(svc.updateStatus('l1', { status: 'RECEIVED' } as any)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.laundryOrder.update).not.toHaveBeenCalled();
  });
});
