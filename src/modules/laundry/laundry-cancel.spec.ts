import { ConflictException, NotFoundException } from '@nestjs/common';
import { LaundryService } from './laundry.service';

// M6: the customer cancels a laundry order before it is collected
// (POST /laundry/orders/:id/cancel); a payment is refunded automatically.
const paid = { id: 'pay1', status: 'SUCCESSFUL', amount: '45.00' };

function setup(over: any = {}, deliveryAfter: any = null) {
  const row = { id: 'l1', customerId: 'c1', status: 'PICKUP_REQUESTED', payment: paid, delivery: null, ...over };
  const tx: any = {
    laundryOrder: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    delivery: {
      updateMany: jest.fn().mockResolvedValue({ count: row.delivery ? 1 : 0 }),
      findUnique: jest.fn().mockResolvedValue(deliveryAfter),
    },
  };
  const prisma: any = {
    laundryOrder: {
      findFirst: jest.fn(({ where }) => Promise.resolve(where.customerId === row.customerId ? row : null)),
      findUnique: jest.fn().mockResolvedValue({ ...row, status: 'CANCELLED' }),
    },
    $transaction: jest.fn((fn) => fn(tx)),
  };
  const events = { emit: jest.fn() };
  const payments = { refund: jest.fn().mockResolvedValue({}) };
  const svc = new LaundryService(prisma, events as any, {} as any, undefined, undefined, payments as any);
  return { svc, prisma, tx, events, payments };
}

describe('LaundryService.cancelByCustomer', () => {
  it('cancels a paid order waiting for pickup and refunds it', async () => {
    const { svc, tx, payments, events } = setup();
    await expect(svc.cancelByCustomer('l1', 'c1')).resolves.toEqual({ id: 'l1', status: 'CANCELLED', refund: 'REFUNDED' });
    expect(tx.laundryOrder.updateMany.mock.calls[0][0].where).toEqual({ id: 'l1', status: 'PICKUP_REQUESTED' });
    expect(payments.refund).toHaveBeenCalledWith('pay1', 'customer:c1', 'Laundry cancelled by the customer');
    expect(events.emit).toHaveBeenCalledWith('laundry.status.updated', expect.objectContaining({ cancelledByCustomer: true }));
  });

  it('an unpaid order is cancelled with nothing to refund', async () => {
    const { svc, payments } = setup({ payment: { ...paid, status: 'PENDING' } });
    await expect(svc.cancelByCustomer('l1', 'c1')).resolves.toMatchObject({ refund: 'NOT_PAID' });
    expect(payments.refund).not.toHaveBeenCalled();
  });

  it('a refused refund leaves it for an admin', async () => {
    const { svc, payments, events } = setup();
    payments.refund.mockRejectedValue(new Error('Paystack said no'));
    await expect(svc.cancelByCustomer('l1', 'c1')).resolves.toMatchObject({ refund: 'PENDING_ADMIN' });
    expect(events.emit).toHaveBeenCalledWith('order.refund.failed', expect.objectContaining({ laundryOrderId: 'l1', paymentId: 'pay1' }));
  });

  it('stops the pickup and tells the rider already on the way', async () => {
    const delivery = { id: 'd1', status: 'EN_ROUTE_TO_PICKUP' };
    const { svc, tx, events } = setup({ delivery }, { status: 'FAILED', claimedByStaffId: 'admin1', partner: null });
    await svc.cancelByCustomer('l1', 'c1');
    expect(tx.delivery.updateMany.mock.calls[0][0].where.status).toEqual({ in: ['ASSIGNED', 'EN_ROUTE_TO_PICKUP'] });
    expect(events.emit).toHaveBeenCalledWith('delivery.cancelled', { deliveryId: 'd1', laundryOrderId: 'l1', staffUserId: 'admin1' });
  });

  it('not once the clothes are collected', async () => {
    await expect(setup({ status: 'RECEIVED' }).svc.cancelByCustomer('l1', 'c1')).rejects.toBeInstanceOf(ConflictException);
    const picked = setup({ delivery: { id: 'd1', status: 'PICKED_UP' } });
    await expect(picked.svc.cancelByCustomer('l1', 'c1')).rejects.toBeInstanceOf(ConflictException);
    expect(picked.payments.refund).not.toHaveBeenCalled();
  });

  it('not when the rider picks up at the same moment', async () => {
    const { svc, payments } = setup({ delivery: { id: 'd1', status: 'EN_ROUTE_TO_PICKUP' } }, { status: 'PICKED_UP' });
    await expect(svc.cancelByCustomer('l1', 'c1')).rejects.toBeInstanceOf(ConflictException);
    expect(payments.refund).not.toHaveBeenCalled();
  });

  it('not an order that changed meanwhile, nor someone else’s', async () => {
    const changed = setup();
    changed.tx.laundryOrder.updateMany.mockResolvedValue({ count: 0 });
    await expect(changed.svc.cancelByCustomer('l1', 'c1')).rejects.toMatchObject({ response: { code: 'ORDER_CHANGED' } });
    await expect(setup().svc.cancelByCustomer('l1', 'other')).rejects.toBeInstanceOf(NotFoundException);
  });
});
