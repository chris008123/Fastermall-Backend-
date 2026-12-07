import { Prisma } from '@prisma/client';
import { reimburseVendorPayment, vendorPaymentFor } from './logistics.service';
import { LogisticsService } from './logistics.service';

// R4 (decided 4 Dec 2026): what a rider pays the restaurant is recorded at
// PAY_VENDOR and paid back into their balance: automatically on delivery,
// after an admin's check if the delivery failed.

describe('vendorPaymentFor', () => {
  it('is the food total without the delivery fee', () => {
    expect(vendorPaymentFor({ totalAmount: '57.50', deliveryFee: '7.50' }).toString()).toBe('50');
    expect(vendorPaymentFor({ totalAmount: new Prisma.Decimal('20.00'), deliveryFee: null }).toString()).toBe('20');
  });
});

describe('reimburseVendorPayment', () => {
  const tx = (claimed = 1) => ({
    delivery: { updateMany: jest.fn().mockResolvedValue({ count: claimed }) },
    driverEarning: { create: jest.fn().mockResolvedValue({}) },
  });

  it('adds what the rider paid to their balance, once', async () => {
    const t = tx();
    await expect(reimburseVendorPayment(t as any, { id: 'd1', partnerId: 'p1', vendorPaidAmount: '50.00' })).resolves.toBe(true);
    expect(t.delivery.updateMany).toHaveBeenCalledWith({
      where: { id: 'd1', vendorReimbursedAt: null },
      data: { vendorReimbursedAt: expect.any(Date) },
    });
    expect(t.driverEarning.create.mock.calls[0][0].data).toMatchObject({
      partnerId: 'p1',
      note: 'Restaurant paid for delivery d1',
    });
    expect(String(t.driverEarning.create.mock.calls[0][0].data.amount)).toBe('50');
  });

  it('does nothing when already paid back, or when nothing was paid', async () => {
    const t = tx(0);
    await expect(reimburseVendorPayment(t as any, { id: 'd1', partnerId: 'p1', vendorPaidAmount: '50' })).resolves.toBe(false);
    expect(t.driverEarning.create).not.toHaveBeenCalled();
    const none = tx();
    await expect(reimburseVendorPayment(none as any, { id: 'd1', partnerId: 'p1', vendorPaidAmount: null })).resolves.toBe(false);
    await expect(reimburseVendorPayment(none as any, { id: 'd1', partnerId: null, vendorPaidAmount: '5' })).resolves.toBe(false);
    expect(none.delivery.updateMany).not.toHaveBeenCalled();
  });
});

describe('LogisticsService.adminReimburseVendorPayment (failed deliveries)', () => {
  const make = (delivery: Record<string, unknown> | null, claimed = 1) => {
    const t = {
      delivery: { updateMany: jest.fn().mockResolvedValue({ count: claimed }) },
      driverEarning: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = {
      delivery: { findUnique: jest.fn().mockResolvedValue(delivery) },
      $transaction: jest.fn((fn: (x: typeof t) => unknown) => fn(t)),
    };
    const svc = Object.create(LogisticsService.prototype) as LogisticsService;
    (svc as any).prisma = prisma;
    return { svc, t };
  };
  const failed = { id: 'd1', status: 'FAILED', partnerId: 'p1', vendorPaidAmount: '50.00', vendorReimbursedAt: null };

  it('pays it back after an admin checks', async () => {
    const { svc, t } = make(failed);
    await expect(svc.adminReimburseVendorPayment('d1', 'admin1')).resolves.toEqual({
      deliveryId: 'd1',
      reimbursed: '50.00',
      reimbursedBy: 'admin1',
    });
    expect(t.driverEarning.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no payment was recorded', { ...failed, vendorPaidAmount: null }, 'NO_VENDOR_PAYMENT'],
    ['the delivery did not fail', { ...failed, status: 'PICKED_UP' }, 'DELIVERY_NOT_FAILED'],
  ])('refuses when %s', async (_n, delivery, code) => {
    await expect(make(delivery).svc.adminReimburseVendorPayment('d1', 'a')).rejects.toMatchObject({ response: { code } });
  });

  it('refuses a second payback', async () => {
    await expect(make(failed, 0).svc.adminReimburseVendorPayment('d1', 'a')).rejects.toMatchObject({
      response: { code: 'ALREADY_REIMBURSED' },
    });
  });

  it('404s an unknown delivery', async () => {
    await expect(make(null).svc.adminReimburseVendorPayment('x', 'a')).rejects.toThrow('Delivery not found');
  });
});
