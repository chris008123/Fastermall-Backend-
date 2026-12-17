import { OrdersService } from './orders.service';

process.env.DELIVERY_CODE_ENCRYPTION_KEY = '0'.repeat(64);

// Ordering a pre-order product without a quote (decided 16 Dec 2026): the fee
// now, the price on delivery, 3 days after the fee is paid.

const MONDAY = '2026-12-21T09:30:00Z';
const bag = {
  id: 'bag', name: 'Leather bag', price: 200, stock: 0, massClass: 'NORMAL', allowsPreOrder: true, vendor: { name: 'Campus Crafts' },
  sizes: [{ id: 'xl', label: 'XL', stock: 0 }],
  attributes: [{ id: 'col', name: 'Color', options: [{ id: 'red', label: 'Red', isActive: true, imageId: null, image: null }] }],
};

function setup(opts: { product?: any; capacity?: number; booked?: number; unpaid?: number; closedDates?: string[]; now?: string } = {}) {
  const created: any[] = [];
  const orders: any[] = [];
  const prisma: any = {
    order: {
      create: jest.fn(async ({ data }) => (created.push(data), { id: 'o1', ...data })),
      findUnique: jest.fn(async ({ where }): Promise<any> => (where.id ? { id: 'o1' } : null)),
      update: jest.fn(),
      findFirst: jest.fn(async ({ where }) => orders.find((o) => o.id === where.id && o.isPreOrder && !o.preOrderDateSetAt && !['CANCELLED', 'REFUNDED'].includes(o.status)) ?? null),
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(async ({ where, data }) => {
        const hit = orders.find((o) => o.id === where.id && (where.preOrderDateSetAt === undefined || o.preOrderDateSetAt === where.preOrderDateSetAt));
        if (hit) Object.assign(hit, data);
        return { count: hit ? 1 : 0 };
      }),
      count: jest.fn(async ({ where }) => (where.deliveryWindowStart ? (opts.booked ?? 0) : (opts.unpaid ?? 0))),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    delivery: { create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn() },
    product: { updateMany: jest.fn() },
    productSize: { updateMany: jest.fn() },
    $executeRaw: jest.fn(),
  };
  prisma.$transaction = jest.fn((fn: any) => fn(prisma));
  const settings = {
    assertOrderingOpen: jest.fn(),
    getAll: jest.fn().mockResolvedValue({
      marketplaceCommitmentEnabled: false, marketplaceDeliveryFee: 5, marketplaceWindowCapacity: opts.capacity ?? 0,
      marketplaceClosedWeekdays: [], marketplaceClosedDates: opts.closedDates ?? [],
      commitmentFeeNormal: 15, commitmentFeeMedium: 30, commitmentFeeHeavy: 50, commitmentDiscountPercent: 0,
    }),
  };
  const marketplace = { getProductsByIds: jest.fn().mockResolvedValue(opts.product === null ? [] : [opts.product ?? bag]), reserveStock: jest.fn() };
  const events = { emit: jest.fn() };
  const payments = { refund: jest.fn().mockResolvedValue({}) };
  const svc: any = new OrdersService(prisma, marketplace as any, {} as any, events as any, { get: jest.fn() } as any, {} as any, settings as any, payments as any);
  svc.now = () => new Date(opts.now ?? MONDAY);
  return { svc, prisma, created, orders, settings, marketplace, events, payments };
}

const dto = (extra: any = {}) => ({ productId: 'bag', sizeId: 'xl', optionIds: ['red'], quantity: 2, slot: 'MORNING', addressLabel: 'Unity Hall, B12', ...extra });

describe('pre-ordering a product', () => {
  it('charges the fee now and the price on delivery, whatever the commitment switch says', async () => {
    const { svc, created, marketplace, events } = setup();
    await svc.createDirectPreOrder('u1', dto({ notes: 'Call me' }), 'key-1');
    expect(created[0]).toMatchObject({
      customerId: 'u1', type: 'MARKETPLACE', isPreOrder: true, idempotencyKey: 'key-1', vendorName: 'Campus Crafts',
      deliveryFee: 15, amountDueOnDelivery: 400, totalAmount: 415, addressLabel: 'Unity Hall, B12', notes: 'Call me',
      deliveryWindowStart: new Date('2026-12-24T10:00:00Z'), deliveryWindowEnd: new Date('2026-12-24T12:00:00Z'),
      originalWindowStart: new Date('2026-12-24T10:00:00Z'),
    });
    expect(created[0].items.create).toEqual([
      { productId: 'bag', sizeId: 'xl', sizeLabel: 'XL', quantity: 2, unitPrice: 200, attributes: [{ attributeId: 'col', name: 'Color', optionId: 'red', label: 'Red' }] },
    ]);
    expect(marketplace.reserveStock).not.toHaveBeenCalled();
    expect(events.emit).toHaveBeenCalledWith('order.created', expect.objectContaining({ id: 'o1' }));
  });

  it('the preview shows the same amounts and both times, for paying now', async () => {
    const preview = await setup({ closedDates: ['2026-12-24'] }).svc.previewPreOrder('bag', 2);
    expect(preview).toMatchObject({ fee: 15, dueOnDelivery: 400, payWithinHours: 48 });
    expect([preview.windows.MORNING.start, preview.windows.AFTERNOON.start]).toEqual(['2026-12-25T10:00:00.000Z', '2026-12-25T16:00:00.000Z']);
  });

  it.each([
    ['an in-stock product', { product: { ...bag, allowsPreOrder: false } }, {}, 'NOT_A_PREORDER'],
    ['a missing choice', {}, { optionIds: [] }, 'OPTION_REQUIRED'],
    ['a missing size', {}, { sizeId: undefined }, 'SIZE_REQUIRED'],
    ["another product's size", {}, { sizeId: 'nope' }, 'SIZE_NOT_FOUND'],
    ['no address', {}, { addressLabel: '  ' }, 'ADDRESS_REQUIRED'],
    ['too many unpaid orders', { unpaid: 2 }, {}, 'TOO_MANY_UNPAID_ORDERS'],
  ])('refuses %s', async (_n, opts, extra, code) => {
    const { svc, created } = setup(opts as any);
    await expect(svc.createDirectPreOrder('u1', dto(extra))).rejects.toMatchObject({ response: { code } });
    expect(created).toHaveLength(0);
  });

  it('says an in-stock product goes in the cart', async () => {
    const { svc } = setup({ product: { ...bag, allowsPreOrder: false } });
    await expect(svc.previewPreOrder('bag', 1)).rejects.toThrow('Leather bag is in stock. Add it to your cart instead.');
  });

  it('404s an unknown product', async () => {
    await expect(setup({ product: null }).svc.createDirectPreOrder('u1', dto())).rejects.toMatchObject({ status: 404 });
  });

  it('stops in maintenance mode', async () => {
    const { svc, settings } = setup();
    settings.assertOrderingOpen.mockRejectedValue(new Error('closed'));
    await expect(svc.createDirectPreOrder('u1', dto())).rejects.toThrow('closed');
  });

  it('a full delivery time is still accepted: the date is a promise', async () => {
    const { svc, created } = setup({ capacity: 3, booked: 3 });
    await svc.createDirectPreOrder('u1', dto());
    expect(created).toHaveLength(1);
  });

  it('a retry with the same key returns the first order', async () => {
    const { svc, prisma, created } = setup();
    prisma.order.findUnique.mockResolvedValue({ id: 'first' });
    svc.findOne = jest.fn().mockResolvedValue({ id: 'first' });
    await expect(svc.createDirectPreOrder('u1', dto(), 'key-1')).resolves.toEqual({ id: 'first' });
    expect(created).toHaveLength(0);
  });
});

const placed = (extra: any = {}) => ({
  id: 'o1', customerId: 'u1', type: 'MARKETPLACE', status: 'PENDING', isPreOrder: true, preOrderDateSetAt: null,
  deliveryWindowStart: new Date('2026-12-24T16:00:00Z'), originalWindowStart: new Date('2026-12-24T16:00:00Z'), rescheduleCount: 0, ...extra,
});

describe('paying the fee fixes the date', () => {
  const paid = { orderId: 'o1', paidAt: new Date('2026-12-22T23:58:00Z') };

  it('3 days after the day it was paid, at the time of day they chose', async () => {
    const { svc, orders, events } = setup({ now: '2026-12-23T00:01:00Z' });
    orders.push(placed());
    await svc.setPreOrderDate(paid);
    expect(orders[0]).toMatchObject({
      deliveryWindowStart: new Date('2026-12-25T16:00:00Z'), deliveryWindowEnd: new Date('2026-12-25T18:00:00Z'),
      originalWindowStart: new Date('2026-12-25T16:00:00Z'), preOrderDateSetAt: new Date('2026-12-23T00:01:00Z'),
    });
    expect(events.emit).toHaveBeenCalledWith('preorder.scheduled', {
      orderId: 'o1', customerId: 'u1', window: expect.objectContaining({ start: '2026-12-25T16:00:00.000Z' }),
    });
  });

  it('the app and the webhook confirming together: one date, one notification', async () => {
    const { svc, orders, events } = setup({ now: '2026-12-23T00:01:00Z' });
    orders.push(placed());
    await Promise.all([svc.setPreOrderDate(paid), svc.setPreOrderDate(paid)]);
    expect(events.emit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an ordinary order', { isPreOrder: false }, paid],
    ['a cancelled pre-order', { status: 'CANCELLED' }, paid],
    ['the payment on delivery', {}, { balanceOrderId: 'o1', paidAt: paid.paidAt }],
  ])('leaves %s alone', async (_n, extra, payment) => {
    const { svc, orders, events } = setup();
    orders.push(placed(extra));
    await svc.setPreOrderDate(payment);
    expect(orders[0].preOrderDateSetAt).toBeNull();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('the regular clean-up dates a paid pre-order that was missed', async () => {
    const { svc, prisma, orders } = setup({ now: '2026-12-23T08:00:00Z' });
    orders.push(placed());
    prisma.order.findMany.mockImplementation(async ({ where }: any) =>
      where.preOrderDateSetAt === null && where.payment?.is?.status === 'SUCCESSFUL' ? [{ ...orders[0], payment: { paidAt: paid.paidAt } }] : [],
    );
    await svc.runScheduledJobs();
    expect(orders[0].deliveryWindowStart).toEqual(new Date('2026-12-25T16:00:00Z'));
  });

  it("the delivery can't be moved until the fee is paid", async () => {
    const { svc, prisma } = setup();
    prisma.order.findFirst.mockResolvedValue(placed({ delivery: null }));
    await expect(svc.rescheduleDelivery('o1', 'u1', '2026-12-25T10:00:00.000Z')).rejects.toMatchObject({ response: { code: 'FEE_NOT_PAID' } });
    prisma.order.findFirst.mockResolvedValue(placed({ delivery: null, preOrderDateSetAt: new Date() }));
    expect((await svc.getDeliveryWindows('o1', 'u1')).canReschedule).toBe(true);
  });
});

describe('the date shown before the fee is paid', () => {
  // Placed on Monday for Thursday afternoon; now it is Wednesday.
  const now = '2026-12-23T08:00:00Z';
  const shown = async (extra: any) => {
    const { svc, prisma } = setup({ now, closedDates: ['2026-12-26'] });
    const order = placed({ items: [], delivery: null, ...extra });
    prisma.order.findFirst.mockResolvedValue(order);
    prisma.order.findMany.mockResolvedValue([order]);
    const one = await svc.findOne('o1', 'u1');
    const [listed] = await svc.findMyOrders('u1');
    expect(listed.deliveryWindow).toEqual(one.deliveryWindow);
    expect(new Date(one.deliveryWindowStart).toISOString()).toBe(one.deliveryWindow.start);
    return one.deliveryWindow.start;
  };

  it('is the date for paying today, closed days skipped', async () => {
    await expect(shown({})).resolves.toBe('2026-12-27T16:00:00.000Z');
  });

  it.each([
    ['once the fee is paid', { preOrderDateSetAt: new Date('2026-12-21T10:00:00Z') }],
    ['on a cancelled one', { status: 'CANCELLED' }],
    ['on an ordinary order', { isPreOrder: false }],
  ])('stays as saved %s', async (_n, extra) => {
    await expect(shown(extra)).resolves.toBe('2026-12-24T16:00:00.000Z');
  });
});

describe('not paying, and cancelling', () => {
  it('a problem dating one pre-order never stops unpaid orders from expiring', async () => {
    const { svc, prisma } = setup();
    prisma.order.findMany.mockImplementation(async ({ where }: any) => (where.preOrderDateSetAt === null ? [{ id: 'bad' }, { id: 'o2' }] : []));
    svc.setPreOrderDate = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    svc.logger.error = jest.fn();
    svc.expireUnpaidOrders = jest.fn().mockResolvedValue(0);
    await svc.runScheduledJobs();
    expect(svc.setPreOrderDate).toHaveBeenCalledTimes(2);
    expect(svc.expireUnpaidOrders).toHaveBeenCalled();
  });

  it('the 30-minute rule skips pre-orders; the 48-hour one covers them', async () => {
    const { svc, prisma } = setup();
    await svc.expireUnpaidOrders(new Date('2026-12-23T10:00:00Z'));
    const [ordinary, pre] = prisma.order.findMany.mock.calls.map(([a]: any) => a.where);
    expect(ordinary).toMatchObject({ preOrderId: null, isPreOrder: false });
    expect(JSON.stringify(pre)).toContain('"isPreOrder":true');
    // 48 hours and the 30-minute grace before now.
    expect(JSON.stringify(pre)).toContain('2026-12-21T09:30:00.000Z');
  });

  it('a lapsed one is cancelled and gives no stock back', async () => {
    const { svc, prisma, orders } = setup();
    orders.push(placed({ items: [{ productId: 'bag', sizeId: 'xl', sizeLabel: 'XL', quantity: 2 }], preOrder: null }));
    prisma.order.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([orders[0]]);
    await expect(svc.expireUnpaidOrders()).resolves.toBe(1);
    expect(orders[0].status).toBe('CANCELLED');
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
    expect(prisma.productSize.updateMany).not.toHaveBeenCalled();
  });

  it('the customer cancelling keeps the fee', async () => {
    const { svc, prisma, orders, payments } = setup();
    orders.push(placed({ status: 'CONFIRMED', amountDueOnDelivery: '400', deliveryFee: '15', items: [], payment: { id: 'fee', status: 'SUCCESSFUL' }, balancePayment: null, delivery: null }));
    prisma.order.findFirst.mockResolvedValue(orders[0]);
    prisma.order.findUnique.mockResolvedValue(orders[0]);
    orders[0].payment.amount = '15';
    const out = await svc.cancelByCustomer('o1', 'u1');
    expect(orders[0].status).toBe('CANCELLED');
    expect(Number(out.deliveryFeeKept)).toBe(15);
    expect(payments.refund).not.toHaveBeenCalled();
  });

  it('Fastermall cancelling refunds the fee', async () => {
    const { svc, prisma, orders, payments } = setup();
    orders.push(placed({ status: 'CONFIRMED', amountDueOnDelivery: '400', deliveryFee: '15', items: [], payment: { id: 'fee', status: 'SUCCESSFUL' }, balancePayment: null, delivery: null }));
    prisma.order.findUnique.mockResolvedValue(orders[0]);
    await svc.updateStatus('o1', { status: 'CANCELLED' });
    expect(payments.refund).toHaveBeenCalledWith('fee', 'admin:order-cancelled', 'Cancelled by Fastermall');
  });
});
