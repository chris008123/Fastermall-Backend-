import { OrdersService } from './orders.service';

// Unpaid orders hold stock and delivery windows: a customer may only have a
// couple open, and a started-but-unfinished payment is given 2 hours, not 24.
function setup(openUnpaid: number, config: Record<string, number> = {}) {
  const prisma: any = {
    order: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(openUnpaid),
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const settings = { assertOrderingOpen: jest.fn() };
  const svc = new OrdersService(
    prisma,
    {} as any,
    {} as any,
    { emit: jest.fn() } as any,
    { get: jest.fn((key: string) => config[key]) } as any,
    {} as any,
    settings as any,
  );
  return { svc, prisma };
}

const dto: any = { type: 'MARKETPLACE', items: [{ productId: 'p1', quantity: 1 }] };

describe('OrdersService unpaid-order limit', () => {
  it('refuses a third unpaid order before anything is saved', async () => {
    const { svc, prisma } = setup(2);
    await expect(svc.createOrder('u1', dto)).rejects.toMatchObject({
      response: { code: 'TOO_MANY_UNPAID_ORDERS', limit: 2 },
    });
    expect(prisma.order.create).not.toHaveBeenCalled();
    // Counts only this customer's orders still waiting for an online payment.
    const where = prisma.order.count.mock.calls[0][0].where;
    expect(where).toMatchObject({ customerId: 'u1', status: 'PENDING' });
    expect(JSON.stringify(where)).toContain('"status":{"not":"SUCCESSFUL"}');
    expect(JSON.stringify(where)).toContain('"method":{"not":"CASH"}');
  });

  it('uses ORDER_MAX_UNPAID when set', async () => {
    await expect(setup(1, { 'orders.maxUnpaidOrders': 1 }).svc.createOrder('u1', dto)).rejects.toMatchObject({
      response: { code: 'TOO_MANY_UNPAID_ORDERS', limit: 1 },
    });
  });

  it('lets the order through while under the limit', async () => {
    const { svc } = setup(1);
    // Passes the limit and fails later on the (unmocked) item lookup instead.
    await expect(svc.createOrder('u1', dto)).rejects.not.toMatchObject({
      response: { code: 'TOO_MANY_UNPAID_ORDERS' },
    });
  });

  it('a retried checkout still gets its original order back', async () => {
    const { svc, prisma } = setup(5);
    prisma.order.findUnique.mockResolvedValueOnce({ id: 'o1' }).mockResolvedValue(null);
    const findOne = jest.spyOn(svc, 'findOne').mockResolvedValue({ id: 'o1' } as any);
    await expect(svc.createOrder('u1', dto, 'key-1')).resolves.toEqual({ id: 'o1' });
    expect(findOne).toHaveBeenCalledWith('o1', 'u1');
    expect(prisma.order.count).not.toHaveBeenCalled();
  });
});

describe('OrdersService.expireUnpaidOrders cut-offs', () => {
  const now = new Date('2026-12-04T12:00:00Z');

  it('gives a started payment 2 hours by default', async () => {
    const { svc, prisma } = setup(0);
    await svc.expireUnpaidOrders(now);
    const where = prisma.order.findMany.mock.calls[0][0].where;
    expect(where.OR[0].createdAt.lt).toEqual(new Date('2026-12-04T11:30:00Z'));
    expect(where.OR[1].createdAt.lt).toEqual(new Date('2026-12-04T10:00:00Z'));
  });

  it('uses ORDER_STARTED_PAYMENT_TIMEOUT_MINUTES when set', async () => {
    const { svc, prisma } = setup(0, { 'orders.startedPaymentTimeoutMinutes': 45 });
    await svc.expireUnpaidOrders(now);
    expect(prisma.order.findMany.mock.calls[0][0].where.OR[1].createdAt.lt).toEqual(new Date('2026-12-04T11:15:00Z'));
  });
});
