import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LaundryVendorsService } from './laundry-vendors.service';

// stored: orders with the split saved; legacy: older orders without it.
function setup(opts: { rate?: string | null; stored?: any; legacy?: any; paid?: string | null } = {}) {
  const stored = opts.stored ?? { _sum: { laundryTotal: '200.00', commissionAmount: '30.00', vendorEarning: '170.00' }, _count: { _all: 4 } };
  const legacy = opts.legacy ?? { _sum: { laundryTotal: '100.00' }, _count: { _all: 2 } };
  const laundryOrder = {
    aggregate: jest.fn(({ where }) => Promise.resolve(where.vendorEarning === null ? legacy : stored)),
  };
  const laundryVendorPayout = {
    aggregate: jest.fn().mockResolvedValue({ _sum: { amount: opts.paid ?? null } }),
    create: jest.fn(({ data }) => Promise.resolve({ id: 'pay1', ...data })),
    findMany: jest.fn().mockResolvedValue([]),
  };
  const tx = { $queryRaw: jest.fn(), laundryOrder, laundryVendorPayout };
  const prisma: any = {
    laundryVendor: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'fastermall-laundry',
        name: 'Fastermall Laundry',
        commissionRate: opts.rate === null ? null : new Prisma.Decimal(opts.rate ?? '10'),
      }),
    },
    laundryOrder,
    laundryVendorPayout,
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  return { svc: new LaundryVendorsService(prisma), prisma, tx };
}

describe('laundry vendor statement', () => {
  it('adds stored splits to older orders split at the current rate', async () => {
    const { svc } = setup({ paid: '50.00' });
    const s = await svc.statement('fastermall-laundry');
    expect(s).toMatchObject({
      completedOrders: 6,
      washingTotal: '300.00',
      commission: '40.00', // 30 stored + 10% of 100
      vendorEarnings: '260.00', // 170 stored + 90
      allTime: { vendorEarnings: '260.00', paidOut: '50.00', owed: '210.00' },
    });
  });

  it('counts only completed, unrefunded orders, in the period asked', async () => {
    const { svc, prisma } = setup();
    await svc.statement('fastermall-laundry', new Date('2026-12-01'), new Date('2027-01-01'));
    const where = prisma.laundryOrder.aggregate.mock.calls[0][0].where;
    expect(where).toMatchObject({ vendorId: 'fastermall-laundry', status: 'COMPLETED', createdAt: { gte: new Date('2026-12-01'), lt: new Date('2027-01-01') } });
    expect(JSON.stringify(where.OR)).toContain('REFUNDED');
  });

  it('404 for an unknown vendor', async () => {
    const { svc, prisma } = setup();
    prisma.laundryVendor.findUnique.mockResolvedValue(null);
    await expect(svc.statement('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('laundry vendor payouts', () => {
  it('records a payout up to what is owed, under a row lock', async () => {
    const { svc, tx } = setup({ paid: '50.00' });
    const payout = await svc.createPayout('fastermall-laundry', { amount: 210, reference: ' MM123 ' }, 'admin1');
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(payout).toMatchObject({ vendorId: 'fastermall-laundry', method: 'MOBILE_MONEY', reference: 'MM123', createdById: 'admin1' });
    expect(String(payout.amount)).toBe('210');
  });

  it('refuses more than is owed', async () => {
    const { svc, tx } = setup({ paid: '50.00' });
    const err = await svc.createPayout('fastermall-laundry', { amount: 210.01 }, 'admin1').catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'MORE_THAN_OWED' });
    expect(tx.laundryVendorPayout.create).not.toHaveBeenCalled();
  });
});
