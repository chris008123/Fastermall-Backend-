import { BadRequestException } from '@nestjs/common';
import { OrdersService } from './orders.service';

process.env.DELIVERY_CODE_ENCRYPTION_KEY = '0'.repeat(64);

function setup(menuItems: any[], vendorFee: any = '7.50', marketplaceFee = 5) {
  const created: any[] = [];
  const prisma: any = {
    foodVendor: { findUnique: jest.fn().mockResolvedValue({ id: 'v1', deliveryFee: vendorFee }) },
    order: {
      create: jest.fn(async ({ data }) => {
        created.push(data);
        return { id: 'o1', ...data };
      }),
      findUnique: jest.fn().mockResolvedValue({ id: 'o1' }),
      count: jest.fn().mockResolvedValue(0),
    },
    delivery: { create: jest.fn() },
  };
  const food = { getMenuItemsByIds: jest.fn().mockResolvedValue(menuItems) };
  const events = { emit: jest.fn() };
  const config = { get: jest.fn((k: string) => (k === 'orders.marketplaceDeliveryFee' ? marketplaceFee : undefined)) };
  const svc = new OrdersService(prisma, {} as any, food as any, events as any, config as any, {} as any);
  return { svc, prisma, created, events };
}

const item = (id: string, vendorId: string, price = 10) => ({ id, vendorId, name: id, price, isAvailable: true });
const dto = (extra: any = {}) => ({
  type: 'FOOD',
  items: [{ menuItemId: 'm1', quantity: 2 }],
  ...extra,
}) as any;

describe('OrdersService food orders', () => {
  it('get no delivery window (they are delivered straight away)', async () => {
    const { svc, created } = setup([item('m1', 'v1', 10)]);
    await svc.createOrder('u1', dto());
    expect(created[0]).not.toHaveProperty('deliveryWindowStart');
  });
});

describe('OrdersService food orders are not offered to riders before payment', () => {
  it('creates the delivery (with its handover code) but does not announce it', async () => {
    const { svc, prisma, events } = setup([item('m1', 'v1', 10)]);
    await svc.createOrder('u1', dto());
    expect(prisma.delivery.create).toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalledWith('delivery.created', expect.anything());
  });
});

describe('OrdersService food delivery fee', () => {
  it('uses the vendor fee and ignores the fee the app sends', async () => {
    const { svc, created } = setup([item('m1', 'v1', 10)]);

    await svc.createOrder('u1', dto({ deliveryFee: 0 }));

    expect(created[0].deliveryFee).toBe(7.5);
    expect(created[0].totalAmount).toBe(27.5); // 2 x 10 + 7.50
  });

  it('cannot be lowered or inflated by the client', async () => {
    const { svc, created } = setup([item('m1', 'v1', 10)]);
    await svc.createOrder('u1', dto({ deliveryFee: 999 }));
    expect(created[0].deliveryFee).toBe(7.5);
  });

  it('rejects a food order that mixes vendors', async () => {
    const { svc } = setup([item('m1', 'v1'), item('m2', 'v2')]);
    await expect(
      svc.createOrder('u1', dto({ items: [{ menuItemId: 'm1', quantity: 1 }, { menuItemId: 'm2', quantity: 1 }] })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('OrdersService marketplace delivery fee', () => {
  it('adds the configured flat fee and ignores the one the client sends', async () => {
    const { svc, created } = setup([], '0', 5);
    (svc as any).marketplace = {
      getProductsByIds: jest.fn().mockResolvedValue([{ id: 'p1', price: 20, stock: 9, name: 'P' }]),
      reserveStock: jest.fn(),
      releaseStock: jest.fn(),
    };

    await svc.createOrder('u1', { type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 1 }], deliveryFee: 0 } as any);

    expect(created).toHaveLength(1);
    expect(created[0].deliveryFee).toBe(5);
    expect(created[0].totalAmount).toBe(25);
  });
});

describe('OrdersService.findMyOrders', () => {
  it('never returns the delivery code hash or encrypted code in the list', async () => {
    const { svc, prisma } = setup([]);
    prisma.order.findMany = jest.fn().mockResolvedValue([
      { id: 'o1', delivery: { id: 'd1', status: 'ASSIGNED', deliveryCodeHash: 'h', deliveryCodeEncrypted: 'e' } },
      { id: 'o2', delivery: null },
    ]);

    const out = await svc.findMyOrders('u1');

    expect(out[0].delivery).toEqual({ id: 'd1', status: 'ASSIGNED' });
    expect(JSON.stringify(out)).not.toMatch(/deliveryCodeHash|deliveryCodeEncrypted/);
    expect(out[1].delivery).toBeNull();
  });

  it('returns every order, newest first, when no options are given', async () => {
    const { svc, prisma } = setup([]);
    prisma.order.findMany = jest.fn().mockResolvedValue([]);

    await svc.findMyOrders('u1');

    const args = prisma.order.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ customerId: 'u1' });
    expect(args.take).toBeUndefined();
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('limits to the newest N of one type when asked', async () => {
    const { svc, prisma } = setup([]);
    prisma.order.findMany = jest.fn().mockResolvedValue([]);

    await svc.findMyOrders('u1', { take: 13, type: 'FOOD' as any });

    const args = prisma.order.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ customerId: 'u1', type: 'FOOD' });
    expect(args.take).toBe(13);
  });
});

describe('OrdersService.countMyOrders', () => {
  it('adds marketplace/food and laundry orders for the customer', async () => {
    const { svc, prisma } = setup([]);
    prisma.order.count = jest.fn().mockResolvedValue(7);
    prisma.laundryOrder = { count: jest.fn().mockResolvedValue(3) };

    await expect(svc.countMyOrders('u1')).resolves.toEqual({ count: 10 });
    expect(prisma.order.count).toHaveBeenCalledWith({ where: { customerId: 'u1' } });
    expect(prisma.laundryOrder.count).toHaveBeenCalledWith({ where: { customerId: 'u1' } });
  });
});

describe('OrdersService.findOne delivery code', () => {
  const order = (delivery: any) => ({ id: 'o1', customerId: 'u1', delivery });

  it('returns the decrypted code without the stored secrets', async () => {
    const { encryptDeliveryCode } = jest.requireActual('../../shared/utils/delivery-code-encryption');
    const { svc, prisma } = setup([]);
    prisma.order.findFirst = jest.fn().mockResolvedValue(
      order({ id: 'd1', deliveryCodeHash: 'h', deliveryCodeEncrypted: encryptDeliveryCode('123456'), deliveryCodeUsed: false }),
    );

    const out: any = await svc.findOne('o1', 'u1');

    expect(out.delivery.code).toBe('123456');
    expect(JSON.stringify(out)).not.toMatch(/deliveryCodeHash|deliveryCodeEncrypted/);
  });

  it('issues a fresh code instead of failing when the stored one cannot be decrypted', async () => {
    const { svc, prisma } = setup([]);
    // Encrypted under a different key: valid format, wrong auth tag.
    const foreign = `${'a'.repeat(24)}:${'b'.repeat(32)}:${'c'.repeat(12)}`;
    prisma.order.findFirst = jest.fn().mockResolvedValue(
      order({ id: 'd1', deliveryCodeHash: 'h', deliveryCodeEncrypted: foreign, deliveryCodeUsed: false }),
    );
    prisma.delivery.update = jest.fn().mockResolvedValue({});

    const out: any = await svc.findOne('o1', 'u1');

    expect(out.delivery.code).toMatch(/^\d{6}$/);
    const { data } = prisma.delivery.update.mock.calls[0][0];
    expect(data.deliveryCodeEncrypted).not.toBe(foreign);
    expect(await require('bcrypt').compare(out.delivery.code, data.deliveryCodeHash)).toBe(true);
  });

  it('leaves the code out when an unreadable code was already used', async () => {
    const { svc, prisma } = setup([]);
    prisma.order.findFirst = jest.fn().mockResolvedValue(
      order({ id: 'd1', deliveryCodeHash: 'h', deliveryCodeEncrypted: 'x:y:z', deliveryCodeUsed: true }),
    );
    prisma.delivery.update = jest.fn();

    const out: any = await svc.findOne('o1', 'u1');

    expect(out.delivery.code).toBeUndefined();
    expect(prisma.delivery.update).not.toHaveBeenCalled();
  });
});

describe('OrdersService maintenance mode', () => {
  it('refuses new orders while maintenance mode is on', async () => {
    const { ServiceUnavailableException } = require('@nestjs/common');
    const { OrdersService } = require('./orders.service');
    const prisma: any = { order: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() } };
    const settings = { assertOrderingOpen: jest.fn().mockRejectedValue(new ServiceUnavailableException('Back soon')), get: jest.fn() };
    const svc = new OrdersService(prisma, {} as any, {} as any, { emit: jest.fn() } as any, { get: jest.fn() } as any, {} as any, settings as any);
    await expect(svc.createOrder('c1', { type: 'MARKETPLACE', items: [{ productId: 'p', quantity: 1 }] } as any)).rejects.toThrow('Back soon');
    expect(prisma.order.create).not.toHaveBeenCalled();
  });
});

describe('OrdersService stock handling', () => {
  const product = { id: 'p1', price: 20, stock: 100, name: 'P' };

  function marketplaceSetup() {
    const s = setup([], '0', 5);
    const marketplace = {
      getProductsByIds: jest.fn().mockResolvedValue([product]),
      reserveStock: jest.fn().mockResolvedValue(undefined),
      releaseStock: jest.fn().mockResolvedValue(undefined),
    };
    (s.svc as any).marketplace = marketplace;
    return { ...s, marketplace };
  }

  it('gives a marketplace order its delivery window from the order time (Ghana = UTC)', async () => {
    const { svc, created } = marketplaceSetup();
    (svc as any).now = () => new Date('2026-11-08T13:45:00Z'); // 1:45 PM -> same-day 4–6 PM
    await svc.createOrder('u1', { type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 1 }] } as any);
    expect(created[0]).toMatchObject({
      deliveryWindowStart: new Date('2026-11-08T16:00:00Z'),
      deliveryWindowEnd: new Date('2026-11-08T18:00:00Z'),
      originalWindowStart: new Date('2026-11-08T16:00:00Z'),
    });
  });

  it('merges duplicate lines so the stock check sees the real total', async () => {
    const { svc, marketplace } = marketplaceSetup();
    await expect(
      svc.createOrder('u1', {
        type: 'MARKETPLACE',
        items: [
          { productId: 'p1', quantity: 60 },
          { productId: 'p1', quantity: 60 },
        ],
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException); // 120 > MAX_LINE_QUANTITY and > stock
    expect(marketplace.reserveStock).not.toHaveBeenCalled();
  });

  it('reserves the merged quantity once', async () => {
    const { svc, marketplace, created } = marketplaceSetup();
    await svc.createOrder('u1', {
      type: 'MARKETPLACE',
      items: [
        { productId: 'p1', quantity: 2 },
        { productId: 'p1', quantity: 3 },
      ],
    } as any);
    expect(marketplace.reserveStock).toHaveBeenCalledWith([{ productId: 'p1', quantity: 5 }]);
    expect(created[0].totalAmount).toBe(105); // 5 x 20 + 5 delivery
  });

  it('gives the stock back and cancels the order row if creating the delivery fails', async () => {
    const { svc, prisma, marketplace } = marketplaceSetup();
    prisma.delivery.create.mockRejectedValue(new Error('db down'));
    prisma.order.updateMany = jest.fn().mockResolvedValue({ count: 1 });

    await expect(
      svc.createOrder('u1', { type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 2 }] } as any),
    ).rejects.toThrow('db down');

    expect(marketplace.releaseStock).toHaveBeenCalledWith([{ productId: 'p1', quantity: 2 }]);
    expect(prisma.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { status: 'CANCELLED' },
    });
  });

  it('does not reserve stock when the reservation itself is refused', async () => {
    const { svc, prisma, marketplace } = marketplaceSetup();
    marketplace.reserveStock.mockRejectedValue(new BadRequestException('Insufficient stock'));
    await expect(
      svc.createOrder('u1', { type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 1 }] } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.order.create).not.toHaveBeenCalled();
  });
});

describe('OrdersService payment method (cash removed)', () => {
  it.each(['CASH', 'cash', 'Cash on delivery', ' cash '])('refuses %p before saving anything', async (paymentMethod) => {
    const { svc, prisma } = setup([item('m1', 'v1', 10)]);
    await expect(svc.createOrder('u1', dto({ paymentMethod }))).rejects.toThrow(/no longer available/);
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it.each([
    ['mobile_money', 'MOBILE_MONEY'],
    ['Mobile Money', 'MOBILE_MONEY'],
    ['card', 'CARD'],
    ['MoMo', 'MoMo'],
    [undefined, undefined],
    ['  ', undefined],
  ])('stores %p as %p', async (paymentMethod, stored) => {
    const { svc, created } = setup([item('m1', 'v1', 10)]);
    await svc.createOrder('u1', dto({ paymentMethod }));
    expect(created[0].paymentMethod).toBe(stored);
  });
});

describe('OrdersService cancel and expiry restock', () => {
  function txSetup(flipCount: number) {
    const tx: any = {
      order: { updateMany: jest.fn().mockResolvedValue({ count: flipCount }) },
      delivery: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn().mockResolvedValue(null) },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma: any = {
      order: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn().mockResolvedValue({ id: 'o1' }) },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    };
    const events = { emit: jest.fn() };
    const config = { get: jest.fn() };
    const svc = new OrdersService(prisma, {} as any, {} as any, events as any, config as any, {} as any);
    return { svc, prisma, tx, events };
  }

  const order = {
    id: 'o1',
    type: 'MARKETPLACE',
    status: 'PENDING',
    items: [{ productId: 'p1', quantity: 3 }],
  };

  it('Fastermall cancelling a commitment order refunds the delivery fee and paid items', async () => {
    const { svc, prisma } = txSetup(1);
    const payments = { refund: jest.fn().mockResolvedValue({}) };
    (svc as any).payments = payments;
    prisma.order.findUnique.mockResolvedValue({
      ...order,
      amountDueOnDelivery: '3340.00',
      payment: { id: 'fee1', status: 'SUCCESSFUL', amount: '50.00' },
      balancePayment: { id: 'bal1', status: 'SUCCESSFUL', amount: '3340.00' },
    });
    await svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(payments.refund.mock.calls.map((c: any[]) => c[0])).toEqual(['fee1', 'bal1']);
    expect(payments.refund).toHaveBeenCalledWith('fee1', 'admin:order-cancelled', 'Cancelled by Fastermall');
  });

  it('an ordinary order cancelled by an admin is left for a refund by hand, as before', async () => {
    const { svc, prisma } = txSetup(1);
    const payments = { refund: jest.fn() };
    (svc as any).payments = payments;
    prisma.order.findUnique.mockResolvedValue({ ...order, payment: { id: 'p', status: 'SUCCESSFUL', amount: '25' } });
    await svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(payments.refund).not.toHaveBeenCalled();
  });

  it('puts stock back once when an order is cancelled', async () => {
    const { svc, prisma, tx } = txSetup(1);
    prisma.order.findUnique.mockResolvedValue(order);
    await svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', allowsPreOrder: false },
      data: { stock: { increment: 3 } },
    });
  });

  it('tells the partner who had accepted the delivery, after the commit', async () => {
    const { svc, prisma, tx, events } = txSetup(1);
    prisma.order.findUnique.mockResolvedValue(order);
    tx.delivery.findFirst.mockResolvedValue({ id: 'd1', partner: { staffUserId: 's1' } });
    await svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(tx.delivery.findFirst.mock.calls[0][0].where).toMatchObject({ orderId: 'o1', partnerId: { not: null } });
    expect(events.emit).toHaveBeenCalledWith('delivery.cancelled', { deliveryId: 'd1', orderId: 'o1', staffUserId: 's1' });
  });

  it('tells nobody when no partner had the delivery, or the order was already cancelled', async () => {
    const a = txSetup(1);
    a.prisma.order.findUnique.mockResolvedValue(order);
    await a.svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(a.events.emit).not.toHaveBeenCalledWith('delivery.cancelled', expect.anything());

    const b = txSetup(0);
    b.prisma.order.findUnique.mockResolvedValue({ ...order, status: 'CANCELLED' });
    b.tx.delivery.findFirst.mockResolvedValue({ id: 'd1', partner: { staffUserId: 's1' } });
    await b.svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(b.events.emit).not.toHaveBeenCalledWith('delivery.cancelled', expect.anything());
  });

  it('does not restock again if the order was already cancelled', async () => {
    const { svc, prisma, tx } = txSetup(0);
    prisma.order.findUnique.mockResolvedValue({ ...order, status: 'CANCELLED' });
    await svc.updateStatus('o1', { status: 'CANCELLED' } as any);
    expect(tx.product.updateMany).not.toHaveBeenCalled();
  });

  it('expires stale unpaid orders and restocks them', async () => {
    const { svc, prisma, tx } = txSetup(1);
    prisma.order.findMany.mockResolvedValueOnce([order]).mockResolvedValueOnce([]);
    const n = await svc.expireUnpaidOrders();
    expect(n).toBe(1);
    expect(tx.product.updateMany).toHaveBeenCalledTimes(1);
  });

  it('never selects cash or paid orders for expiry', async () => {
    const { svc, prisma } = txSetup(1);
    prisma.order.findMany.mockResolvedValue([]);
    await svc.expireUnpaidOrders();
    const json = JSON.stringify(prisma.order.findMany.mock.calls[0][0].where);
    expect(json).toContain('"method":{"not":"CASH"}');
    expect(json).toContain('"status":{"not":"SUCCESSFUL"}');
  });
});

describe('OrdersService marketplace: the customer picks the delivery window', () => {
  const market = (extra: any = {}) =>
    ({ type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 1 }], ...extra }) as any;
  function marketSetup(now: string) {
    const s = setup([], '0', 5);
    (s.svc as any).marketplace = {
      getProductsByIds: jest.fn().mockResolvedValue([{ id: 'p1', price: 20, stock: 9, name: 'P' }]),
      reserveStock: jest.fn(),
      releaseStock: jest.fn(),
    };
    jest.spyOn(s.svc as any, 'now').mockReturnValue(new Date(now));
    return s;
  }

  it('lists six windows from the earliest one', async () => {
    const { svc } = marketSetup('2026-12-02T10:30:00Z');
    const { windows } = await svc.getCheckoutWindows();
    expect(windows).toHaveLength(6);
    expect(windows[0]).toMatchObject({ slot: 'AFTERNOON', start: '2026-12-02T16:00:00.000Z' });
  });

  it('books the window the customer chose', async () => {
    const { svc, created } = marketSetup('2026-12-02T10:30:00Z');
    await svc.createOrder('u1', market({ deliveryWindowStart: '2026-12-03T10:00:00.000Z' }));
    expect(created[0]).toMatchObject({
      deliveryWindowStart: new Date('2026-12-03T10:00:00Z'),
      deliveryWindowEnd: new Date('2026-12-03T12:00:00Z'),
      originalWindowStart: new Date('2026-12-03T10:00:00Z'),
    });
  });

  it('uses the earliest window when none is sent (older apps)', async () => {
    const { svc, created } = marketSetup('2026-12-02T10:30:00Z');
    await svc.createOrder('u1', market());
    expect(created[0].deliveryWindowStart).toEqual(new Date('2026-12-02T16:00:00Z'));
  });

  it('refuses a window that was not offered (past, too far ahead or not a slot) before taking stock', async () => {
    const { svc, created } = marketSetup('2026-12-02T10:30:00Z');
    for (const start of ['2026-12-02T10:00:00Z', '2026-12-09T10:00:00Z', '2026-12-03T13:00:00Z']) {
      const err = await svc.createOrder('u1', market({ deliveryWindowStart: start })).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ code: 'WINDOW_NOT_AVAILABLE' });
    }
    expect((svc as any).marketplace.reserveStock).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
  });
});

describe('OrdersService marketplace commitment', () => {
  function commitSetup(enabled: boolean, products: any[], discount = 0) {
    const s = setup([], '0', 5);
    (s.svc as any).marketplace = {
      getProductsByIds: jest.fn().mockResolvedValue(products),
      reserveStock: jest.fn(),
      releaseStock: jest.fn(),
    };
    (s.svc as any).settings = {
      assertOrderingOpen: jest.fn(),
      getAll: jest.fn().mockResolvedValue({
        marketplaceDeliveryFee: 5,
        marketplaceCommitmentEnabled: enabled,
        commitmentFeeNormal: 15,
        commitmentFeeMedium: 30,
        commitmentFeeHeavy: 50,
        commitmentDiscountPercent: discount,
      }),
    };
    return s;
  }
  const p = (id: string, price: number, massClass: string) => ({ id, price, stock: 9, name: id, massClass });
  const order = (items: any[]) => ({ type: 'MARKETPLACE', items }) as any;

  it('charges the heaviest item\'s fee once and leaves the items to pay on delivery', async () => {
    const { svc, created } = commitSetup(true, [p('cup', 20, 'NORMAL'), p('fridge', 3000, 'HEAVY'), p('fan', 300, 'MEDIUM')]);
    await svc.createOrder('u1', order([
      { productId: 'cup', quantity: 2 },
      { productId: 'fridge', quantity: 1 },
      { productId: 'fan', quantity: 1 },
    ]));
    expect(created[0]).toMatchObject({ deliveryFee: 50, amountDueOnDelivery: 3340, totalAmount: 3390 });
  });

  it('applies the seasonal discount', async () => {
    const { svc, created } = commitSetup(true, [p('cup', 20, 'NORMAL')], 20);
    await svc.createOrder('u1', order([{ productId: 'cup', quantity: 1 }]));
    expect(created[0]).toMatchObject({ deliveryFee: 12, amountDueOnDelivery: 20, totalAmount: 32 });
  });

  it('when switched off, keeps the flat fee and full payment up front', async () => {
    const { svc, created } = commitSetup(false, [p('fridge', 3000, 'HEAVY')]);
    await svc.createOrder('u1', order([{ productId: 'fridge', quantity: 1 }]));
    expect(created[0]).toMatchObject({ deliveryFee: 5, amountDueOnDelivery: 0, totalAmount: 3005 });
  });

  it('never applies to food', async () => {
    const s = commitSetup(true, []);
    (s.svc as any).food = { getMenuItemsByIds: jest.fn().mockResolvedValue([item('m1', 'v1', 10)]) };
    s.prisma.foodVendor.findUnique.mockResolvedValue({ id: 'v1', deliveryFee: '7.50' });
    await s.svc.createOrder('u1', dto());
    expect(s.created[0]).toMatchObject({ deliveryFee: 7.5, amountDueOnDelivery: 0, totalAmount: 27.5 });
  });
});
