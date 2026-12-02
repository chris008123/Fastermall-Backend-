import { ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LogisticsService } from './logistics.service';
import { isDispatchReady } from '../../shared/utils/dispatch-ready';

// Riders (and admins) are only offered a delivery once the customer has paid.
describe('paid before dispatch', () => {
  describe('isDispatchReady', () => {
    it.each([
      ['a paid order', { orderId: 'o1', order: { payment: { status: 'SUCCESSFUL', method: 'MOBILE_MONEY' } } }, true],
      ['an unpaid order', { orderId: 'o1', order: { payment: { status: 'PENDING', method: 'MOBILE_MONEY' } } }, false],
      ['a failed payment', { orderId: 'o1', order: { payment: { status: 'FAILED', method: 'CARD' } } }, false],
      ['an order with no payment row yet', { orderId: 'o1', order: { payment: null } }, false],
      ['a legacy cash order (paid at the door)', { orderId: 'o1', order: { payment: { status: 'PENDING', method: 'CASH' } } }, true],
      ['a laundry delivery (created after payment)', { orderId: null, order: null }, true],
    ])('%s', (_name, delivery, ready) => {
      expect(isDispatchReady(delivery as any)).toBe(ready);
    });
  });

  describe('LogisticsService', () => {
    let svc: LogisticsService;
    let prisma: any;
    let events: EventEmitter2;

    beforeEach(() => {
      prisma = {
        delivery: { findUnique: jest.fn(), create: jest.fn(), count: jest.fn() },
        laundryOrder: { findUnique: jest.fn().mockResolvedValue({ status: 'PICKUP_REQUESTED' }) },
        deliveryPartnerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', staffUserId: 's1' }) },
        $transaction: jest.fn(),
      };
      events = new EventEmitter2();
      jest.spyOn(events, 'emit');
      svc = new LogisticsService(prisma, events);
    });

    it('refuses to let a rider claim an unpaid food order (409 ORDER_NOT_PAID)', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'd1', orderId: 'o1', partnerId: null, claimedByStaffId: null, status: 'ASSIGNED',
        order: { type: 'FOOD', payment: { status: 'PENDING', method: 'MOBILE_MONEY' } },
      });
      const err = await svc.claim('d1', 's1', 'DELIVERY_PARTNER').catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ code: 'ORDER_NOT_PAID' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses an admin too, for an unpaid marketplace order', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'm1', orderId: 'o2', partnerId: null, claimedByStaffId: null, status: 'ASSIGNED',
        order: { type: 'MARKETPLACE', payment: { status: 'PENDING', method: 'CARD' } },
      });
      await expect(svc.claim('m1', 'admin1', 'ADMIN')).rejects.toThrow(ConflictException);
    });

    it('hides an unpaid food job from a rider opening it', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        id: 'd1', orderId: 'o1', partnerId: null, partner: null, status: 'ASSIGNED',
        order: { type: 'FOOD' }, statusEvents: [],
      });
      prisma.delivery.count.mockResolvedValue(0);
      await expect(svc.findOne('d1', 's1', 'DELIVERY_PARTNER')).rejects.toThrow('Delivery not found');
    });

    it('announces the waiting delivery to riders once the order is paid', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd1', status: 'ASSIGNED', partnerId: null, claimedByStaffId: null });
      await svc.handlePaymentSuccessful({ orderId: 'o1' });
      expect(events.emit).toHaveBeenCalledWith('delivery.created', { deliveryId: 'd1', orderId: 'o1' });
      expect(prisma.delivery.create).not.toHaveBeenCalled();
    });

    it('does not announce a delivery that was already taken or closed', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd1', status: 'FAILED', partnerId: null, claimedByStaffId: null });
      await svc.handlePaymentSuccessful({ orderId: 'o1' });
      expect(events.emit).not.toHaveBeenCalledWith('delivery.created', expect.anything());
    });

    it('does not send a rider for a laundry order that expired before the payment landed', async () => {
      prisma.laundryOrder.findUnique.mockResolvedValue({ status: 'CANCELLED' });
      await svc.handlePaymentSuccessful({ laundryOrderId: 'l1' });
      expect(prisma.delivery.create).not.toHaveBeenCalled();
    });
  });
});
