import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Prisma, StaffRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ROLES_KEY } from '../../shared/decorators/roles.decorator';
import { CustomerGuard } from '../../shared/guards/customer.guard';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { RateRiderDto } from './dto/rider-rating.dto';
import {
  AdminRiderRatingsController,
  CustomerRiderRatingController,
  MyRiderRatingController,
} from './rider-ratings.controller';
import { RiderRatingsService, riderAverage } from './rider-ratings.service';

const DAY = 24 * 60 * 60 * 1000;
const delivered = new Date('2026-12-10T12:00:00Z');
const row = (over: object = {}) => ({
  id: 'r1', deliveryId: 'd1', partnerId: 'p1', userId: 'u1', rating: 4, comment: 'Kind', createdAt: delivered, removedAt: null, ...over,
});
const order = (over: object = {}, delivery: object | null = {}) => ({
  id: 'o1', type: 'FOOD', status: 'DELIVERED',
  delivery: delivery && { id: 'd1', partnerId: 'p1', status: 'DELIVERED', verifiedAt: delivered, riderRating: null, ...delivery },
  ...over,
});

function setup(now = new Date(delivered.getTime() + DAY)) {
  const prisma: any = {
    order: { findFirst: jest.fn().mockResolvedValue(order()) },
    riderRating: {
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row(data))),
      aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 4.25 }, _count: { _all: 5 } }),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    deliveryPartnerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
  };
  const svc = new RiderRatingsService(prisma);
  jest.spyOn(svc as any, 'now').mockReturnValue(now);
  return { svc, prisma };
}

describe('RateRiderDto', () => {
  const errors = (body: object) => validateSync(plainToInstance(RateRiderDto, body));
  it('takes whole stars from 1 to 5 and a comment up to 1000 characters', () => {
    expect(errors({ rating: 1 })).toHaveLength(0);
    expect(errors({ rating: 5, comment: 'a'.repeat(1000) })).toHaveLength(0);
    for (const rating of [0, 6, 4.5, '5', undefined]) expect(errors({ rating })).not.toHaveLength(0);
    expect(errors({ rating: 5, comment: 'a'.repeat(1001) })).not.toHaveLength(0);
  });
});

describe('rating a rider', () => {
  it('stores it against the delivery and its rider', async () => {
    const { svc, prisma } = setup();
    const res = await svc.rate('o1', 'u1', { rating: 4, comment: '  Kind  ' });
    expect(prisma.order.findFirst.mock.calls[0][0].where).toEqual({ id: 'o1', customerId: 'u1' });
    expect(prisma.riderRating.create).toHaveBeenCalledWith({
      data: { deliveryId: 'd1', partnerId: 'p1', userId: 'u1', rating: 4, comment: 'Kind' },
    });
    expect(res).toEqual({
      canRate: false,
      rateBy: new Date(delivered.getTime() + 7 * DAY),
      rating: { rating: 4, comment: 'Kind', createdAt: delivered },
    });
  });

  it('a blank comment is stored as none', async () => {
    const { svc, prisma } = setup();
    await svc.rate('o1', 'u1', { rating: 5, comment: '   ' });
    expect(prisma.riderRating.create.mock.calls[0][0].data.comment).toBeNull();
  });

  it("someone else's order is not found", async () => {
    const { svc, prisma } = setup();
    prisma.order.findFirst.mockResolvedValue(null);
    await expect(svc.rate('o1', 'u2', { rating: 5 })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.state('o1', 'u2')).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['a marketplace order', order({ type: 'MARKETPLACE' })],
    ['a cancelled order', order({ status: 'CANCELLED' })],
    ['a failed delivery', order({}, { status: 'FAILED', verifiedAt: null })],
    ['a delivery without a rider', order({}, { partnerId: null })],
    ['an order without a delivery', order({}, null)],
  ])('refuses %s', async (_name, found) => {
    const { svc, prisma } = setup();
    prisma.order.findFirst.mockResolvedValue(found);
    await expect(svc.rate('o1', 'u1', { rating: 5 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.state('o1', 'u1')).resolves.toEqual({ canRate: false, rateBy: null, rating: null });
    expect(prisma.riderRating.create).not.toHaveBeenCalled();
  });

  it('is open for exactly 7 days', async () => {
    const last = new Date(delivered.getTime() + 7 * DAY);
    await expect(setup(last).svc.rate('o1', 'u1', { rating: 5 })).resolves.toBeDefined();
    const late = setup(new Date(last.getTime() + 1));
    await expect(late.svc.rate('o1', 'u1', { rating: 5 })).rejects.toMatchObject({ response: { code: 'RATING_CLOSED' } });
    await expect(late.svc.state('o1', 'u1')).resolves.toMatchObject({ canRate: false });
  });

  it('only once, also when two taps arrive together', async () => {
    const rated = setup();
    rated.prisma.order.findFirst.mockResolvedValue(order({}, { riderRating: row() }));
    await expect(rated.svc.rate('o1', 'u1', { rating: 1 })).rejects.toMatchObject({ response: { code: 'ALREADY_RATED' } });

    const race = setup();
    race.prisma.riderRating.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    const error = await race.svc.rate('o1', 'u1', { rating: 1 }).catch((e: any) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'ALREADY_RATED' });
  });

  it("a removed rating isn't shown and can't be given again", async () => {
    const { svc, prisma } = setup();
    prisma.order.findFirst.mockResolvedValue(order({}, { riderRating: row({ removedAt: delivered }) }));
    await expect(svc.state('o1', 'u1')).resolves.toMatchObject({ canRate: false, rating: null });
    await expect(svc.rate('o1', 'u1', { rating: 5 })).rejects.toMatchObject({ response: { code: 'ALREADY_RATED' } });
  });
});

describe('what the rider sees', () => {
  it('the average to one decimal and the count from 5 ratings on, nothing else', async () => {
    const { svc, prisma } = setup();
    await expect(svc.myRating('s1')).resolves.toEqual({ average: 4.3, count: 5 });
    expect(prisma.riderRating.aggregate.mock.calls[0][0].where).toEqual({ partnerId: 'p1', removedAt: null });
  });

  it('nothing below 5 ratings', async () => {
    const { svc, prisma } = setup();
    prisma.riderRating.aggregate.mockResolvedValue({ _avg: { rating: 2 }, _count: { _all: 4 } });
    await expect(svc.myRating('s1')).resolves.toEqual({ average: null, count: null });
  });

  it('404 without a partner profile', async () => {
    const { svc, prisma } = setup();
    prisma.deliveryPartnerProfile.findUnique.mockResolvedValue(null);
    await expect(svc.myRating('s1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('riderAverage rounds to one decimal; null without ratings', () => {
    expect(riderAverage(4.333)).toBe(4.3);
    expect(riderAverage(null)).toBeNull();
  });
});

describe('admins', () => {
  it('list the ratings still standing, newest first, with order and customer', async () => {
    const { svc, prisma } = setup();
    prisma.riderRating.findMany.mockResolvedValue([
      { ...row(), delivery: { orderId: 'o1' }, user: { id: 'u1', fullName: 'Ama Mensah' } },
    ]);
    prisma.riderRating.count.mockResolvedValue(21);
    await expect(svc.listForPartner('s1', { page: 1, pageSize: 20 })).resolves.toEqual({
      data: [{ id: 'r1', rating: 4, comment: 'Kind', createdAt: delivered, orderId: 'o1', customer: { id: 'u1', fullName: 'Ama Mensah' } }],
      page: 1, pageSize: 20, hasMore: true, total: 21,
    });
    expect(prisma.riderRating.findMany.mock.calls[0][0].where).toEqual({ partnerId: 'p1', removedAt: null });
  });

  it('remove one: the row stays without its comment', async () => {
    const { svc, prisma } = setup();
    await expect(svc.remove('r1')).resolves.toEqual({ deleted: true });
    expect(prisma.riderRating.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', removedAt: null },
      data: { removedAt: expect.any(Date), comment: null },
    });
    prisma.riderRating.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.remove('r1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('who may call what', () => {
  const guards = (c: any) => Reflect.getMetadata(GUARDS_METADATA, c);
  const roles = (c: any) => Reflect.getMetadata(ROLES_KEY, c);
  it('customers rate, riders read their average, admins read and remove', () => {
    expect(guards(CustomerRiderRatingController)).toEqual([JwtAuthGuard, CustomerGuard]);
    expect(guards(MyRiderRatingController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(roles(MyRiderRatingController)).toEqual([StaffRole.DELIVERY_PARTNER]);
    expect(guards(AdminRiderRatingsController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(roles(AdminRiderRatingsController)).toEqual([StaffRole.ADMIN]);
  });
});
