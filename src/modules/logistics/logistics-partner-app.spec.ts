import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LogisticsService } from './logistics.service';
import { DISPATCH_READY } from '../../shared/utils/dispatch-ready';

// A paid order: deliveries are only offered once the customer has paid.
const PAID = { status: 'SUCCESSFUL', method: 'MOBILE_MONEY' };

describe('LogisticsService — food-only rule for delivery partners', () => {
  let svc: LogisticsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      delivery: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        update: jest.fn(),
        // findOne: an open job is visible only once its order is paid.
        count: jest.fn().mockResolvedValue(1),
      },
      deliveryPartnerProfile: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1', staffUserId: 's1' }),
      },
      // withPartnerEarning: what was paid for delivered food jobs.
      driverEarning: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    svc = new LogisticsService(prisma, new EventEmitter2());
  });

  describe('findUnassigned', () => {
    it('only returns food deliveries to a delivery partner', async () => {
      await svc.findUnassigned('DELIVERY_PARTNER');
      expect(prisma.delivery.findMany.mock.calls[0][0].where).toMatchObject({
        partnerId: null,
        order: { type: 'FOOD' },
        AND: [DISPATCH_READY],
      });
    });

    it('applies the food filter when the role is missing', async () => {
      await svc.findUnassigned(undefined);
      expect(prisma.delivery.findMany.mock.calls[0][0].where).toMatchObject({ order: { type: 'FOOD' } });
    });

    it('lets an admin see every unassigned delivery', async () => {
      await svc.findUnassigned('ADMIN');
      const where = prisma.delivery.findMany.mock.calls[0][0].where;
      expect(where).toEqual({ partnerId: null, claimedByStaffId: null, status: 'ASSIGNED', AND: [DISPATCH_READY] });
      expect(where.order).toBeUndefined();
    });
  });

  describe('claim', () => {
    it('refuses a marketplace delivery', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd1', partnerId: null, status: 'ASSIGNED', order: { type: 'MARKETPLACE', payment: PAID } });
      await expect(svc.claim('d1', 's1', 'DELIVERY_PARTNER')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a laundry delivery (no order attached)', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd2', partnerId: null, status: 'ASSIGNED', order: null, laundryOrderId: 'l1' });
      await expect(svc.claim('d2', 's1', 'DELIVERY_PARTNER')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lets a partner claim a food delivery', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd3', orderId: 'o3', partnerId: null, status: 'ASSIGNED', order: { type: 'FOOD', payment: PAID } });
      prisma.$transaction.mockResolvedValue({ id: 'd3', status: 'EN_ROUTE_TO_PICKUP', orderId: 'o3', laundryOrderId: null, order: { customer: { id: 'c1' } }, laundryOrder: null });
      await expect(svc.claim('d3', 's1', 'DELIVERY_PARTNER')).resolves.toMatchObject({ id: 'd3' });
      expect(prisma.$transaction).toHaveBeenCalled();
    });
  });

  describe('updateStatus — ordered steps', () => {
    let tx: any;

    const delivery = (status: string) => ({ id: 'd1', status, partnerId: 'p1', claimedByStaffId: null, orderId: 'o1', order: { type: 'FOOD', payment: PAID } });
    const dto = (status: string) => ({ status }) as any;

    beforeEach(() => {
      tx = {
        delivery: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            id: 'd1',
            status: 'PICKED_UP',
            orderId: 'o1',
            laundryOrderId: null,
            order: { customer: { id: 'c1' } },
            laundryOrder: null,
          }),
        },
        order: { update: jest.fn() },
        deliveryStatusEvent: { create: jest.fn() },
      };
      prisma.$transaction.mockImplementation((fn: any) => fn(tx));
    });

    it('moves EN_ROUTE_TO_PICKUP to PICKED_UP and records the time', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('EN_ROUTE_TO_PICKUP'));
      await svc.updateStatus('d1', dto('PICKED_UP'), 's1');
      expect(tx.delivery.updateMany).toHaveBeenCalledWith({
        where: { id: 'd1', status: 'EN_ROUTE_TO_PICKUP' },
        data: { status: 'PICKED_UP' },
      });
      expect(tx.deliveryStatusEvent.create).toHaveBeenCalledWith({
        data: { deliveryId: 'd1', status: 'PICKED_UP' },
      });
      expect(tx.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: { status: 'OUT_FOR_DELIVERY' },
      });
    });

    it('has an optional PAY_VENDOR step: EN_ROUTE_TO_PICKUP -> PAY_VENDOR -> PICKED_UP', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('EN_ROUTE_TO_PICKUP'));
      await svc.updateStatus('d1', dto('PAY_VENDOR'), 's1');
      expect(tx.delivery.updateMany).toHaveBeenLastCalledWith({ where: { id: 'd1', status: 'EN_ROUTE_TO_PICKUP' }, data: { status: 'PAY_VENDOR' } });
      expect(tx.deliveryStatusEvent.create).toHaveBeenLastCalledWith({ data: { deliveryId: 'd1', status: 'PAY_VENDOR' } });
      expect(tx.order.update).not.toHaveBeenCalled();

      prisma.delivery.findUnique.mockResolvedValue(delivery('PAY_VENDOR'));
      await svc.updateStatus('d1', dto('PICKED_UP'), 's1');
      expect(tx.delivery.updateMany).toHaveBeenLastCalledWith({ where: { id: 'd1', status: 'PAY_VENDOR' }, data: { status: 'PICKED_UP' } });
    });

    it('PAY_VENDOR records what the rider paid the restaurant (food total, no delivery fee)', async () => {
      prisma.delivery.findUnique.mockResolvedValue({
        ...delivery('EN_ROUTE_TO_PICKUP'),
        order: { type: 'FOOD', payment: PAID, totalAmount: '57.50', deliveryFee: '7.50' },
      });
      await svc.updateStatus('d1', dto('PAY_VENDOR'), 's1');
      const data = tx.delivery.updateMany.mock.calls.at(-1)[0].data;
      expect(data).toMatchObject({ status: 'PAY_VENDOR', vendorPaidAt: expect.any(Date) });
      expect(String(data.vendorPaidAmount)).toBe('50');
    });

    it('PAY_VENDOR is skippable, so older app versions keep working', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('EN_ROUTE_TO_PICKUP'));
      await expect(svc.updateStatus('d1', dto('PICKED_UP'), 's1')).resolves.toBeDefined();
    });

    it('rejects a wrong move with a stable code and the allowed next steps', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('PAY_VENDOR'));
      const err: any = await svc.updateStatus('d1', dto('EN_ROUTE_TO_CUSTOMER'), 's1').catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      // FAILED is always allowed from an in-progress stage (report a failed delivery).
      expect(err.getResponse()).toMatchObject({ code: 'INVALID_STAGE_TRANSITION', allowed: ['PICKED_UP', 'FAILED'] });
      prisma.delivery.findUnique.mockResolvedValue(delivery('PICKED_UP'));
      const back: any = await svc.updateStatus('d1', dto('PAY_VENDOR'), 's1').catch((e) => e);
      expect(back.getResponse().code).toBe('INVALID_STAGE_TRANSITION');
    });

    it('moves PICKED_UP to EN_ROUTE_TO_CUSTOMER', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('PICKED_UP'));
      await svc.updateStatus('d1', dto('EN_ROUTE_TO_CUSTOMER'), 's1');
      expect(tx.delivery.updateMany).toHaveBeenCalled();
    });

    it.each([
      ['a DELIVERED job cannot be reopened', 'DELIVERED', 'PICKED_UP'],
      ['a FAILED job cannot be reopened', 'FAILED', 'PICKED_UP'],
      ['a step cannot be skipped', 'EN_ROUTE_TO_PICKUP', 'EN_ROUTE_TO_CUSTOMER'],
      ['a step cannot go backwards', 'PICKED_UP', 'EN_ROUTE_TO_PICKUP'],
      ['an assigned job must be started before pickup', 'ASSIGNED', 'PICKED_UP'],
      ['DELIVERED cannot be set here (food: only through verify-code)', 'EN_ROUTE_TO_CUSTOMER', 'DELIVERED'],
      ['FAILED cannot be set on a job that was never started', 'ASSIGNED', 'FAILED'],
    ])('rejects: %s', async (_name, from, to) => {
      prisma.delivery.findUnique.mockResolvedValue(delivery(from));
      await expect(svc.updateStatus('d1', dto(to), 's1')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('treats a repeated tap on the current step as a no-op', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('PICKED_UP'));
      await expect(svc.updateStatus('d1', dto('PICKED_UP'), 's1')).resolves.toMatchObject({ status: 'PICKED_UP' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects when the status changed between read and write', async () => {
      prisma.delivery.findUnique.mockResolvedValue(delivery('EN_ROUTE_TO_PICKUP'));
      tx.delivery.updateMany.mockResolvedValue({ count: 0 });
      const err: any = await svc.updateStatus('d1', dto('PICKED_UP'), 's1').catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().code).toBe('DELIVERY_STATE_CHANGED');
      expect(tx.deliveryStatusEvent.create).not.toHaveBeenCalled();
    });

    it('rejects a partner who does not own the delivery', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ ...delivery('PICKED_UP'), partnerId: 'other' });
      await expect(svc.updateStatus('d1', dto('EN_ROUTE_TO_CUSTOMER'), 's1')).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('claim — already taken', () => {
    it('returns 409 when the job already has a partner', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd1', orderId: 'o1', partnerId: 'other', status: 'EN_ROUTE_TO_PICKUP', order: { type: 'FOOD', payment: PAID } });
      await expect(svc.claim('d1', 's1', 'DELIVERY_PARTNER')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('returns 409 when someone else wins the race inside the transaction', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd1', orderId: 'o1', partnerId: null, status: 'ASSIGNED', order: { type: 'FOOD', payment: PAID } });
      const tx = { $queryRaw: jest.fn(), delivery: { count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }), findUniqueOrThrow: jest.fn() }, order: { update: jest.fn() }, deliveryStatusEvent: { create: jest.fn() } };
      prisma.$transaction.mockImplementation((fn: any) => fn(tx));
      await expect(svc.claim('d1', 's1', 'DELIVERY_PARTNER')).rejects.toBeInstanceOf(ConflictException);
      expect(tx.delivery.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(tx.deliveryStatusEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('verifyDeliveryCode', () => {
    let hash: string;
    let tx: any;

    const job = (over: any = {}) => ({
      id: 'd1', partnerId: 'p1', orderId: 'o1', status: 'EN_ROUTE_TO_CUSTOMER',
      deliveryCodeUsed: false, deliveryCodeHash: hash, deliveryCodeAttempts: 0, deliveryCodeLockedUntil: null,
      order: { customerId: 'c1' }, laundryOrder: null, ...over,
    });

    beforeAll(async () => { hash = await bcrypt.hash('123456', 4); });

    beforeEach(() => {
      prisma.delivery.update = jest.fn().mockResolvedValue({ deliveryCodeAttempts: 1 });
      prisma.delivery.updateMany = jest.fn().mockResolvedValue({ count: 1 });
      tx = {
        delivery: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'd1', status: 'DELIVERED', orderId: 'o1', laundryOrderId: null }) },
        order: { update: jest.fn() },
        deliveryStatusEvent: { create: jest.fn() },
        driverEarning: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      };
      prisma.$transaction.mockImplementation((fn: any) => fn(tx));
    });

    it('completes the job with the right code', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job());
      await expect(svc.verifyDeliveryCode('d1', '123456', 's1')).resolves.toMatchObject({ status: 'DELIVERED' });
      expect(tx.driverEarning.create).toHaveBeenCalledTimes(1);
    });

    it('pays back what the rider paid the restaurant, on top of the delivery pay', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job({ vendorPaidAmount: '50.00', vendorReimbursedAt: null }));
      await svc.verifyDeliveryCode('d1', '123456', 's1');
      expect(tx.driverEarning.create).toHaveBeenCalledTimes(2);
      expect(tx.driverEarning.create.mock.calls[1][0].data).toMatchObject({ partnerId: 'p1', note: 'Restaurant paid for delivery d1' });
      expect(tx.delivery.updateMany).toHaveBeenCalledWith({ where: { id: 'd1', vendorReimbursedAt: null }, data: { vendorReimbursedAt: expect.any(Date) } });
    });

    it('rejects a job that has not been picked up yet', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job({ status: 'EN_ROUTE_TO_PICKUP' }));
      await expect(svc.verifyDeliveryCode('d1', '123456', 's1')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.delivery.update).not.toHaveBeenCalled();
    });

    it('rejects a partner who does not own the job', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job({ partnerId: 'other' }));
      await expect(svc.verifyDeliveryCode('d1', '123456', 's1')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a wrong code and counts the attempt', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job());
      await expect(svc.verifyDeliveryCode('d1', '000000', 's1')).rejects.toThrow('Invalid delivery code');
      expect(prisma.delivery.update).toHaveBeenCalledWith(expect.objectContaining({ data: { deliveryCodeAttempts: { increment: 1 } } }));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('locks the job on the 5th wrong code', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job());
      prisma.delivery.update.mockResolvedValueOnce({ deliveryCodeAttempts: 5 });
      await expect(svc.verifyDeliveryCode('d1', '000000', 's1')).rejects.toThrow('Too many incorrect attempts');
      expect(prisma.delivery.update).toHaveBeenCalledTimes(2);
    });

    it('does not even compare once over the limit (even with the right code)', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job());
      prisma.delivery.update.mockResolvedValueOnce({ deliveryCodeAttempts: 6 });
      await expect(svc.verifyDeliveryCode('d1', '123456', 's1')).rejects.toThrow('Too many incorrect attempts');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses while locked', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job({ deliveryCodeLockedUntil: new Date(Date.now() + 60000) }));
      await expect(svc.verifyDeliveryCode('d1', '123456', 's1')).rejects.toThrow('temporarily locked');
      expect(prisma.delivery.update).not.toHaveBeenCalled();
    });

    it('resets the attempts once an old lock has expired', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job({ deliveryCodeAttempts: 5, deliveryCodeLockedUntil: new Date(Date.now() - 1000) }));
      await svc.verifyDeliveryCode('d1', '123456', 's1');
      expect(prisma.delivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { deliveryCodeAttempts: 0, deliveryCodeLockedUntil: null } }));
    });

    it('returns 409 when a parallel request already completed the job', async () => {
      prisma.delivery.findUnique.mockResolvedValue(job());
      tx.delivery.updateMany.mockResolvedValue({ count: 0 });
      await expect(svc.verifyDeliveryCode('d1', '123456', 's1')).rejects.toBeInstanceOf(ConflictException);
      expect(tx.driverEarning.create).not.toHaveBeenCalled();
    });
  });

  describe('getMyProfile and stage history', () => {
    it('returns the partner profile', async () => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue({ id: 'p1', staffUserId: 's1', isAvailable: false });
      await expect(svc.getMyProfile('s1')).resolves.toMatchObject({ id: 'p1' });
      expect(prisma.deliveryPartnerProfile.findUnique.mock.calls[0][0].include.staffUser.select).not.toHaveProperty('passwordHash');
    });

    it('404s for an account with no partner profile', async () => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue(null);
      await expect(svc.getMyProfile('s9')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('adds stageHistory as [{ stage, at }] to my deliveries', async () => {
      const at = new Date('2026-10-24T14:14:00Z');
      prisma.delivery.findMany.mockResolvedValue([{ id: 'd1', statusEvents: [{ status: 'PICKED_UP', createdAt: at }] }]);
      const [d] = (await svc.myDeliveries('s1')) as any[];
      expect(d.stageHistory).toEqual([{ stage: 'PICKED_UP', at }]);
    });
  });

  describe('delivery lists: filter, paging, updatedSince', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 9, 24, 12, m));
    const row = (id: string, m: number) => ({ id, createdAt: at(m), statusEvents: [] });

    beforeEach(() => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue({ id: 'p1' });
    });

    it('keeps answering with a plain array when no paging is asked for', async () => {
      prisma.delivery.findMany.mockResolvedValue([row('d1', 5)]);
      const out: any = await svc.myDeliveries('s1');
      expect(Array.isArray(out)).toBe(true);
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].take).toBeUndefined();
    });

    it('filters by one or several statuses', async () => {
      prisma.delivery.findMany.mockResolvedValue([]);
      await svc.myDeliveries('s1', undefined, { status: ['DELIVERED'] as any });
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].where).toMatchObject({ partnerId: 'p1', status: { in: ['DELIVERED'] } });
    });

    it('returns only jobs changed after updatedSince', async () => {
      prisma.delivery.findMany.mockResolvedValue([]);
      await svc.myDeliveries('s1', undefined, { updatedSince: '2026-10-24T14:00:00.000Z' });
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].where.updatedAt).toEqual({ gt: new Date('2026-10-24T14:00:00.000Z') });
    });

    it('returns a page with a cursor when there is more, fetching one extra row', async () => {
      prisma.delivery.findMany.mockResolvedValue([row('d3', 30), row('d2', 20), row('d1', 10)]);
      const page: any = await svc.myDeliveries('s1', undefined, { limit: 2 });
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].take).toBe(3);
      expect(page.items.map((d: any) => d.id)).toEqual(['d3', 'd2']);
      expect(page.nextCursor).toEqual(expect.any(String));
      expect(page.items[0].stageHistory).toEqual([]);
    });

    it('has no cursor on the last page, and continues after a cursor', async () => {
      prisma.delivery.findMany.mockResolvedValue([row('d1', 10)]);
      const last: any = await svc.myDeliveries('s1', undefined, { limit: 2 });
      expect(last.nextCursor).toBeNull();

      const cursor = Buffer.from(`${at(20).toISOString()}|d2`).toString('base64url');
      await svc.myDeliveries('s1', undefined, { limit: 2, cursor });
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].where.OR).toEqual([
        { createdAt: { lt: at(20) } },
        { createdAt: at(20), id: { lt: 'd2' } },
      ]);
    });

    it('rejects a garbage cursor', async () => {
      await expect(svc.myDeliveries('s1', undefined, { cursor: '%%%' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('pages the unassigned list oldest first, and stays an array without paging', async () => {
      prisma.delivery.findMany.mockResolvedValue([row('d1', 10), row('d2', 20)]);
      expect(Array.isArray(await svc.findUnassigned('DELIVERY_PARTNER'))).toBe(true);

      const page: any = await svc.findUnassigned('DELIVERY_PARTNER', { limit: 1 });
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toEqual(expect.any(String));
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);

      const cursor = Buffer.from(`${at(10).toISOString()}|d1`).toString('base64url');
      await svc.findUnassigned('DELIVERY_PARTNER', { cursor });
      expect(prisma.delivery.findMany.mock.calls.at(-1)[0].where.OR).toEqual([
        { createdAt: { gt: at(10) } },
        { createdAt: at(10), id: { gt: 'd1' } },
      ]);
    });
  });

  describe('handover code never reaches the partner app', () => {
    const secret = { deliveryCodeHash: '$2b$hash', deliveryCodeEncrypted: 'enc', deliveryCodeAttempts: 2, deliveryCodeLockedUntil: null };
    const row = (id: string) => ({ id, status: 'ASSIGNED', createdAt: new Date(), statusEvents: [], ...secret });
    const clean = (d: any) => { for (const k of Object.keys(secret)) expect(d).not.toHaveProperty(k); };

    beforeEach(() => { prisma.deliveryPartnerProfile.findUnique.mockResolvedValue({ id: 'p1', staffUserId: 's1' }); });

    it('is stripped from the unassigned list, with and without paging', async () => {
      prisma.delivery.findMany.mockResolvedValue([row('d1')]);
      (await svc.findUnassigned('DELIVERY_PARTNER') as any[]).forEach(clean);
      ((await svc.findUnassigned('DELIVERY_PARTNER', { limit: 5 }) as any).items as any[]).forEach(clean);
    });

    it('is stripped from my deliveries, plain and paged', async () => {
      prisma.delivery.findMany.mockResolvedValue([row('d1')]);
      (await svc.myDeliveries('s1') as any[]).forEach(clean);
      ((await svc.myDeliveries('s1', undefined, { limit: 5 }) as any).items as any[]).forEach(clean);
    });

    it('is stripped from the repeated-tap response of advance-stage', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ id: 'd1', status: 'PICKED_UP', partnerId: 'p1', claimedByStaffId: null, orderId: 'o1', order: { type: 'FOOD', payment: PAID }, ...secret });
      clean(await svc.updateStatus('d1', { status: 'PICKED_UP' } as any, 's1'));
    });
  });

  describe('findOne', () => {
    const base = { id: 'd1', status: 'ASSIGNED', partnerId: null, partner: null, order: { type: 'FOOD', payment: PAID }, statusEvents: [{ status: 'PICKED_UP', createdAt: new Date('2026-10-24T14:14:00Z') }], deliveryCodeHash: 'h', deliveryCodeEncrypted: 'e' };

    it('lets a partner open a food job that is still waiting, without secrets and with history', async () => {
      prisma.delivery.findUnique.mockResolvedValue(base);
      const d: any = await svc.findOne('d1', 's1', 'DELIVERY_PARTNER');
      expect(d.stageHistory).toEqual([{ stage: 'PICKED_UP', at: new Date('2026-10-24T14:14:00Z') }]);
      expect(d).not.toHaveProperty('deliveryCodeHash');
      expect(d).not.toHaveProperty('deliveryCodeEncrypted');
    });

    it('lets a partner open their own job', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ ...base, status: 'PICKED_UP', partnerId: 'p1', partner: { id: 'p1', staffUserId: 's1' } });
      await expect(svc.findOne('d1', 's1', 'DELIVERY_PARTNER')).resolves.toMatchObject({ id: 'd1' });
    });

    it("answers 404 for someone else's job and for a non-food job", async () => {
      prisma.delivery.findUnique.mockResolvedValue({ ...base, status: 'PICKED_UP', partnerId: 'p2', partner: { id: 'p2', staffUserId: 's2' } });
      await expect(svc.findOne('d1', 's1', 'DELIVERY_PARTNER')).rejects.toBeInstanceOf(NotFoundException);
      prisma.delivery.findUnique.mockResolvedValue({ ...base, order: { type: 'MARKETPLACE', payment: PAID } });
      await expect(svc.findOne('d1', 's1', 'DELIVERY_PARTNER')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets an admin open any delivery, and 404s for an unknown id', async () => {
      prisma.delivery.findUnique.mockResolvedValue({ ...base, status: 'DELIVERED', partnerId: 'p2', partner: { id: 'p2', staffUserId: 's2' } });
      await expect(svc.findOne('d1', 'admin1', 'ADMIN')).resolves.toMatchObject({ id: 'd1' });
      prisma.delivery.findUnique.mockResolvedValue(null);
      await expect(svc.findOne('nope', 'admin1', 'ADMIN')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('own profile and availability', () => {
    const profile = { id: 'p1', staffUserId: 's1', isAvailable: false, payoutNetwork: 'MTN', payoutNumber: '0241234567', staffUser: { fullName: 'Ama' } };

    it('shows only a masked payout number, never the full one', async () => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue(profile);
      const me: any = await svc.getMyProfile('s1');
      expect(me.payoutDestination).toEqual({ network: 'MTN', numberMasked: '024****567' });
      expect(me).not.toHaveProperty('payoutNumber');
      expect(JSON.stringify(me)).not.toContain('0241234567');
    });

    it('has a null destination when none is set', async () => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue({ ...profile, payoutNetwork: null, payoutNumber: null });
      expect((await svc.getMyProfile('s1') as any).payoutDestination).toBeNull();
    });

    it('going online records being seen; the answer has no full payout number', async () => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue(profile);
      prisma.deliveryPartnerProfile.update = jest.fn().mockResolvedValue({ ...profile, isAvailable: true });
      const out: any = await svc.updatePartnerStatus('s1', { isAvailable: true });
      expect(prisma.deliveryPartnerProfile.update.mock.calls[0][0].data.lastSeenAt).toBeInstanceOf(Date);
      expect(out.isAvailable).toBe(true);
      expect(out).not.toHaveProperty('payoutNumber');
    });

    it('going offline clears the stored position', async () => {
      prisma.deliveryPartnerProfile.findUnique.mockResolvedValue(profile);
      prisma.deliveryPartnerProfile.update = jest.fn().mockResolvedValue(profile);
      await svc.updatePartnerStatus('s1', { isAvailable: false });
      expect(prisma.deliveryPartnerProfile.update.mock.calls[0][0].data).toEqual({
        isAvailable: false, currentLat: null, currentLng: null, locationAt: null, locationAccuracyM: null,
      });
    });
  });
});
