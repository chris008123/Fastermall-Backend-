import { BadRequestException, ConflictException } from '@nestjs/common';
import { OrdersService } from './orders.service';

process.env.DELIVERY_CODE_ENCRYPTION_KEY = '0'.repeat(64);

// Paying for a pre-order (decided 12 Dec 2026): accepting a quote makes a
// commitment order. Ghana time = UTC. 2 Dec 2026 is a Wednesday.
function setup(now: string, opts: { capacity?: number; accepted?: number } = {}) {
  const created: any[] = [];
  const tx: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    order: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async ({ data }) => {
        created.push(data);
        return { id: 'o-pre', ...data };
      }),
    },
    preOrderRequest: { updateMany: jest.fn().mockResolvedValue({ count: opts.accepted ?? 1 }) },
  };
  const prisma: any = {
    order: {
      findUnique: jest.fn().mockResolvedValue({ id: 'o-pre', createdAt: new Date(now), items: [], payment: null, delivery: null }),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    preOrderRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    delivery: { create: jest.fn() },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const settings = {
    assertOrderingOpen: jest.fn(),
    getAll: jest.fn().mockResolvedValue({
      marketplaceDeliveryFee: 5,
      marketplaceCommitmentEnabled: false,
      marketplaceWindowCapacity: opts.capacity ?? 0,
      marketplaceClosedWeekdays: [],
      marketplaceClosedDates: [],
    }),
  };
  const addresses = {
    getOwned: jest.fn().mockResolvedValue({ id: 'a1', label: 'Hostel', hostel: 'Pent', room: 'B12', lat: 5.6, lng: -0.18 }),
  };
  const events = { emit: jest.fn() };
  const svc = new OrdersService(prisma, {} as any, {} as any, events as any, { get: jest.fn() } as any, addresses as any, settings as any);
  (svc as any).now = () => new Date(now);
  return { svc, prisma, tx, created, events, settings };
}

const accept = (extra: any = {}) => ({
  preOrderId: 'pre1',
  productId: 'shoe',
  quotedPrice: 450,
  fee: 27,
  description: 'Black sneakers, size 42',
  addressLabel: 'Pent hostel, B12',
  ...extra,
});

describe('a pre-order quote becomes a commitment order', () => {
  it('fee now, the quoted price on delivery, one line, in the window picked', async () => {
    const { svc, tx, created, events } = setup('2026-12-02T10:30:00Z');
    await svc.createPreOrderOrder('u1', accept({ deliveryWindowStart: '2026-12-03T16:00:00.000Z', notes: 'Call me' }));
    expect(tx.preOrderRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'pre1', customerId: 'u1', status: 'QUOTED' },
      data: { status: 'ACCEPTED', decidedAt: new Date('2026-12-02T10:30:00Z') },
    });
    expect(created[0]).toMatchObject({
      customerId: 'u1',
      type: 'MARKETPLACE',
      preOrderId: 'pre1',
      totalAmount: 477,
      deliveryFee: 27,
      amountDueOnDelivery: 450,
      addressLabel: 'Pent hostel, B12',
      items: { create: [{ productId: 'shoe', quantity: 1, unitPrice: 450 }] },
      deliveryWindowStart: new Date('2026-12-03T16:00:00Z'),
    });
    expect(created[0].notes).toBe('Pre-order: Black sneakers, size 42\nCall me');
    // The payment row (the fee) is made from this, as for any order.
    expect(events.emit).toHaveBeenCalledWith('order.created', expect.objectContaining({ id: 'o-pre' }));
  });

  it('a saved address is copied onto the order', async () => {
    const { svc, created, prisma } = setup('2026-12-02T10:30:00Z');
    await svc.createPreOrderOrder('u1', accept({ addressLabel: undefined, addressId: 'a1' }));
    expect(created[0].addressLabel).toContain('B12');
    expect(prisma.delivery.create.mock.calls[0][0].data).toMatchObject({ orderId: 'o-pre', dropoffLat: 5.6 });
  });

  it('needs somewhere to deliver it', async () => {
    const { svc, created } = setup('2026-12-02T10:30:00Z');
    const err = await svc.createPreOrderOrder('u1', accept({ addressLabel: '  ' })).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'ADDRESS_REQUIRED' });
    expect(created).toHaveLength(0);
  });

  it('only windows starting within 3 days are offered or accepted', async () => {
    const { svc, created } = setup('2026-12-02T10:30:00Z');
    const { windows } = await svc.getPreOrderWindows();
    expect(windows.map((w: any) => w.start.slice(5, 13))).toEqual(['12-02T16', '12-03T10', '12-03T16', '12-04T10', '12-04T16', '12-05T10']);
    const err = await svc.createPreOrderOrder('u1', accept({ deliveryWindowStart: '2026-12-05T16:00:00.000Z' })).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'WINDOW_NOT_AVAILABLE' });
    expect(created).toHaveLength(0);
  });

  it('a quote that changed meanwhile (or a second tap) makes no order', async () => {
    const { svc, created, events } = setup('2026-12-02T10:30:00Z', { accepted: 0 });
    const err = await svc.createPreOrderOrder('u1', accept()).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'PREORDER_CHANGED' });
    expect(created).toHaveLength(0);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('a full window is refused under the window lock', async () => {
    const { svc, tx } = setup('2026-12-02T10:30:00Z', { capacity: 1 });
    tx.order.count.mockResolvedValue(1);
    const err = await svc.createPreOrderOrder('u1', accept({ deliveryWindowStart: '2026-12-03T10:00:00.000Z' })).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'WINDOW_FULL' });
    expect(tx.preOrderRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('an unpaid pre-order lapses', () => {
  it('the ordinary 30-minute sweep leaves pre-order orders alone', async () => {
    const { svc, prisma } = setup('2026-12-02T10:30:00Z');
    await svc.expireUnpaidOrders(new Date('2026-12-02T10:30:00Z'));
    expect(prisma.order.findMany.mock.calls[0][0].where).toMatchObject({ preOrderId: null });
    expect(prisma.order.findMany.mock.calls[1][0].where.AND[1]).toEqual({ OR: [{ preOrderId: { not: null } }, { isPreOrder: true }] });
  });

  it('after 48 hours (or the window start), plus a short grace: the order is cancelled, no stock returned, the request EXPIRED', async () => {
    const { svc, prisma, tx, events } = setup('2026-12-02T10:30:00Z');
    (tx as any).order.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    (tx as any).delivery = { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn() };
    (tx as any).product = { updateMany: jest.fn() };
    const now = new Date('2026-12-04T12:00:00Z');
    prisma.order.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'o-pre', type: 'MARKETPLACE', preOrderId: 'pre1', items: [{ productId: 'shoe', quantity: 1 }], preOrder: { id: 'pre1', customerId: 'u1' } },
      ]);
    expect(await svc.expireUnpaidOrders(now)).toBe(1);
    const where = prisma.order.findMany.mock.calls[1][0].where;
    // 48 hours + 30 minutes before now, or a window that started 30 minutes ago.
    expect(where.AND[0].OR).toEqual([
      { createdAt: { lt: new Date('2026-12-02T11:30:00Z') } },
      { deliveryWindowStart: { lt: new Date('2026-12-04T11:30:00Z') } },
    ]);
    expect((tx as any).product.updateMany).not.toHaveBeenCalled();
    expect(prisma.preOrderRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'pre1', status: 'ACCEPTED' }, data: { status: 'EXPIRED' } });
    expect(events.emit).toHaveBeenCalledWith('preorder.status.updated', { requestId: 'pre1', customerId: 'u1', status: 'EXPIRED' });
  });

  it('an unpaid pre-order does not count against the unpaid-order limit', async () => {
    const { svc, prisma } = setup('2026-12-02T10:30:00Z');
    await (svc as any).assertUnpaidOrderRoom('u1');
    expect(prisma.order.count.mock.calls[0][0].where).toMatchObject({ customerId: 'u1', preOrderId: null });
  });
});
