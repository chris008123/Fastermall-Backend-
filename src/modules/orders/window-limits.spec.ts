import { BadRequestException, ConflictException } from '@nestjs/common';
import { OrdersService } from './orders.service';

process.env.DELIVERY_CODE_ENCRYPTION_KEY = '0'.repeat(64);

// Admin limits on marketplace delivery windows: most orders per window and
// closed days. Ghana time = UTC. 2 Dec 2026 is a Wednesday; 6 Dec a Sunday.
type Rules = { capacity?: number; closedWeekdays?: number[]; closedDates?: string[] };

function setup(now: string, rules: Rules = {}, booked: Record<string, number> = {}, order: any = {}) {
  const created: any[] = [];
  const row = {
    id: 'o1',
    type: 'MARKETPLACE',
    status: 'PENDING',
    deliveryWindowStart: new Date('2026-12-03T10:00:00Z'),
    originalWindowStart: new Date('2026-12-03T10:00:00Z'),
    rescheduleCount: 0,
    delivery: { status: 'ASSIGNED', claimedByStaffId: null },
    ...order,
  };
  const count = jest.fn(({ where }) => Promise.resolve(booked[where.deliveryWindowStart.toISOString()] ?? 0));
  const tx: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    order: {
      count,
      create: jest.fn(async ({ data }) => {
        created.push(data);
        return { id: 'new', ...data };
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma: any = {
    order: {
      findFirst: jest.fn().mockResolvedValue(row),
      findUnique: jest.fn().mockResolvedValue({ id: 'new' }),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }) => {
        created.push(data);
        return { id: 'new', ...data };
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      groupBy: jest.fn(({ where }) =>
        Promise.resolve(
          (where.deliveryWindowStart.in as Date[])
            .filter((d) => booked[d.toISOString()])
            .map((d) => ({ deliveryWindowStart: d, _count: { _all: booked[d.toISOString()] } })),
        ),
      ),
    },
    delivery: { create: jest.fn() },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const settings = {
    assertOrderingOpen: jest.fn(),
    getAll: jest.fn().mockResolvedValue({
      marketplaceDeliveryFee: 5,
      marketplaceCommitmentEnabled: false,
      marketplaceWindowCapacity: rules.capacity ?? 0,
      marketplaceClosedWeekdays: rules.closedWeekdays ?? [],
      marketplaceClosedDates: rules.closedDates ?? [],
    }),
  };
  const marketplace = {
    getProductsByIds: jest.fn().mockResolvedValue([{ id: 'p1', price: 20, stock: 9, name: 'P', massClass: 'NORMAL' }]),
    reserveStock: jest.fn().mockResolvedValue(undefined),
    releaseStock: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new OrdersService(prisma, marketplace as any, {} as any, { emit: jest.fn() } as any, { get: jest.fn() } as any, {} as any, settings as any);
  (svc as any).now = () => new Date(now);
  return { svc, prisma, tx, created, marketplace };
}

const buy = (extra: any = {}) => ({ type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 1 }], ...extra }) as any;
const starts = (ws: { start: string }[]) => ws.map((w) => w.start.slice(5, 13));

describe('checkout windows with closed days', () => {
  it('skips closed weekdays and holidays', async () => {
    // Saturday 5 Dec, 4 PM: next is Sunday (closed), then Mon 7 (holiday).
    const { svc } = setup('2026-12-05T16:00:00Z', { closedWeekdays: [0], closedDates: ['2026-12-07'] });
    const { windows } = await svc.getCheckoutWindows();
    expect(starts(windows)).toEqual(['12-08T10', '12-08T16', '12-09T10', '12-09T16', '12-10T10', '12-10T16']);
  });

  it('refuses a closed day even if sent directly', async () => {
    const { svc, created } = setup('2026-12-05T16:00:00Z', { closedWeekdays: [0] });
    const err = await svc.createOrder('u1', buy({ deliveryWindowStart: '2026-12-06T10:00:00.000Z' })).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'WINDOW_NOT_AVAILABLE' });
    expect(created).toHaveLength(0);
  });
});

describe('checkout windows with a limit per window', () => {
  it('a full window is not offered', async () => {
    const { svc } = setup('2026-12-02T10:30:00Z', { capacity: 2 }, { '2026-12-02T16:00:00.000Z': 2, '2026-12-03T10:00:00.000Z': 1 });
    const { windows } = await svc.getCheckoutWindows();
    expect(starts(windows)).toEqual(['12-03T10', '12-03T16', '12-04T10', '12-04T16', '12-05T10', '12-05T16']);
  });

  it('without a window, books the earliest one with room', async () => {
    const { svc, created } = setup('2026-12-02T10:30:00Z', { capacity: 2 }, { '2026-12-02T16:00:00.000Z': 2 });
    await svc.createOrder('u1', buy());
    expect(created[0].deliveryWindowStart).toEqual(new Date('2026-12-03T10:00:00Z'));
  });

  it('counts and books under a lock on the window', async () => {
    const { svc, tx, created } = setup('2026-12-02T10:30:00Z', { capacity: 2 }, { '2026-12-03T10:00:00.000Z': 1 });
    await svc.createOrder('u1', buy({ deliveryWindowStart: '2026-12-03T10:00:00.000Z' }));
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.order.count.mock.calls[0][0].where).toMatchObject({ type: 'MARKETPLACE', status: { notIn: ['CANCELLED', 'REFUNDED'] } });
    expect(created).toHaveLength(1);
  });

  it('if the last place went a moment ago: 409 WINDOW_FULL and the stock goes back', async () => {
    const s = setup('2026-12-02T10:30:00Z', { capacity: 2 });
    // The list (groupBy) still showed room, but inside the lock it is full.
    s.tx.order.count.mockResolvedValue(2);
    const err = await s.svc.createOrder('u1', buy({ deliveryWindowStart: '2026-12-03T10:00:00.000Z' })).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'WINDOW_FULL' });
    expect(s.created).toHaveLength(0);
    expect(s.marketplace.releaseStock).toHaveBeenCalled();
  });

  it('no limit (0): no lock, no counting', async () => {
    const { svc, prisma } = setup('2026-12-02T10:30:00Z', { capacity: 0 });
    await svc.createOrder('u1', buy());
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.order.groupBy).not.toHaveBeenCalled();
  });

  it('every window booked or closed: 409 NO_WINDOWS_AVAILABLE', async () => {
    const { svc, marketplace } = setup('2026-12-02T10:30:00Z', { closedWeekdays: [], closedDates: [] }, {});
    jest.spyOn(svc as any, 'bookableWindows').mockResolvedValue([]);
    const err = await svc.createOrder('u1', buy()).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'NO_WINDOWS_AVAILABLE' });
    expect(marketplace.reserveStock).not.toHaveBeenCalled();
  });
});

describe('rescheduling with limits and closed days', () => {
  it('marks full windows, never the one the order is in', async () => {
    const { svc } = setup('2026-12-02T20:00:00Z', { capacity: 1 }, { '2026-12-03T10:00:00.000Z': 1, '2026-12-03T16:00:00.000Z': 1 });
    const out = await svc.getDeliveryWindows('o1', 'c1');
    expect(out.options.map((o) => [o.start.slice(5, 13), o.full, o.available])).toEqual([
      ['12-03T10', false, true],
      ['12-03T16', true, false],
      ['12-04T10', false, true],
    ]);
  });

  it('skips closed days when offering where to move', async () => {
    const { svc } = setup('2026-12-02T20:00:00Z', { closedDates: ['2026-12-04'] });
    const out = await svc.getDeliveryWindows('o1', 'c1');
    expect(out.options.map((o) => o.start.slice(5, 13))).toEqual(['12-03T10', '12-03T16', '12-05T10']);
  });

  it('moving into a full window is 409 WINDOW_FULL', async () => {
    const s = setup('2026-12-02T20:00:00Z', { capacity: 1 });
    s.tx.order.count.mockResolvedValue(1);
    const err = await s.svc.rescheduleDelivery('o1', 'c1', '2026-12-03T16:00:00.000Z').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'WINDOW_FULL' });
    expect(s.tx.order.count.mock.calls[0][0].where.id).toEqual({ not: 'o1' });
    expect(s.tx.order.updateMany).not.toHaveBeenCalled();
  });
});
