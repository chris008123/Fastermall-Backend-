import { NotFoundException } from '@nestjs/common';
import { OrdersService } from './orders.service';

// An admin marks a commitment order as refused by the customer
// (POST /orders/:id/refused): cancelled, stock back, delivery fee kept.
function setup(order: Record<string, unknown> | null, opts: { flipped?: number } = {}) {
  const tx = {
    order: { updateMany: jest.fn().mockResolvedValue({ count: opts.flipped ?? 1 }) },
    delivery: { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma: any = {
    order: {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce(order)
        .mockResolvedValue(order ? { ...order, status: 'CANCELLED' } : null),
      update: jest.fn().mockResolvedValue({}),
    },
    delivery: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const events = { emit: jest.fn() };
  const payments = { refund: jest.fn().mockResolvedValue({}) };
  const svc = new OrdersService(prisma, {} as any, {} as any, events as any, { get: jest.fn() } as any, {} as any, undefined, payments as any);
  return { svc, prisma, tx, events, payments };
}

const commitmentOrder = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  customerId: 'u1',
  type: 'MARKETPLACE',
  status: 'OUT_FOR_DELIVERY',
  amountDueOnDelivery: 120,
  items: [{ productId: 'p1', quantity: 1 }],
  payment: { id: 'fee1', status: 'SUCCESSFUL', amount: 50 },
  balancePayment: null,
  ...over,
});

describe('OrdersService.markRefusedByCustomer', () => {
  it('cancels the order out for delivery, puts stock back and keeps the fee', async () => {
    const { svc, prisma, tx, payments, events } = setup(commitmentOrder());
    await expect(svc.markRefusedByCustomer('o1', 'admin1', 'Not at home, would not pay')).resolves.toEqual({
      id: 'o1',
      status: 'CANCELLED',
      refusedByCustomer: true,
      deliveryFeeKept: '50',
      refund: 'NOT_PAID',
    });
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: { in: ['CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY'] } },
      data: { status: 'CANCELLED' },
    });
    expect(tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', allowsPreOrder: false }, data: { stock: { increment: 1 } } });
    expect(prisma.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { feeForfeited: true } });
    expect(prisma.delivery.updateMany).toHaveBeenCalledWith({
      where: { orderId: 'o1', status: 'FAILED' },
      data: { failureReason: 'Customer refused: Not at home, would not pay' },
    });
    // The fee is never refunded.
    expect(payments.refund).not.toHaveBeenCalled();
    expect(events.emit).toHaveBeenCalledWith('order.status.updated', expect.objectContaining({ status: 'CANCELLED' }));
  });

  it('refunds the items if they were already paid, but still keeps the fee', async () => {
    const { svc, payments } = setup(
      commitmentOrder({ balancePayment: { id: 'bal1', status: 'SUCCESSFUL', amount: 120 } }),
    );
    await expect(svc.markRefusedByCustomer('o1', 'admin1')).resolves.toMatchObject({ refund: 'REFUNDED', deliveryFeeKept: '50' });
    expect(payments.refund).toHaveBeenCalledTimes(1);
    expect(payments.refund).toHaveBeenCalledWith('bal1', 'admin:admin1', 'Customer refused the delivery');
  });

  it('refuses orders that are not paid on delivery', async () => {
    await expect(
      setup(commitmentOrder({ amountDueOnDelivery: 0 })).svc.markRefusedByCustomer('o1', 'a'),
    ).rejects.toMatchObject({ response: { code: 'NOT_COMMITMENT_ORDER' } });
    await expect(
      setup(commitmentOrder({ type: 'FOOD' })).svc.markRefusedByCustomer('o1', 'a'),
    ).rejects.toMatchObject({ response: { code: 'NOT_COMMITMENT_ORDER' } });
  });

  it('refuses unpaid and closed orders', async () => {
    await expect(
      setup(commitmentOrder({ status: 'PENDING' })).svc.markRefusedByCustomer('o1', 'a'),
    ).rejects.toMatchObject({ response: { code: 'ORDER_NOT_REFUSABLE' } });
    await expect(
      setup(commitmentOrder({ status: 'DELIVERED' })).svc.markRefusedByCustomer('o1', 'a'),
    ).rejects.toMatchObject({ response: { code: 'ORDER_NOT_REFUSABLE' } });
  });

  it('answers 409 when the order changed at the same moment, and 404 when missing', async () => {
    await expect(setup(commitmentOrder(), { flipped: 0 }).svc.markRefusedByCustomer('o1', 'a')).rejects.toMatchObject({
      response: { code: 'ORDER_CHANGED' },
    });
    await expect(setup(null).svc.markRefusedByCustomer('o1', 'a')).rejects.toBeInstanceOf(NotFoundException);
  });
});
