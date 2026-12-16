import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DeliveryStatus, OrderStatus, OrderType, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ListRiderRatingsQueryDto, RateRiderDto } from './dto/rider-rating.dto';

const RATING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// With fewer ratings the average would give away who gave which score.
export const MIN_RATINGS_SHOWN_TO_RIDER = 5;

const ALREADY_RATED = { message: 'You have already rated this delivery', code: 'ALREADY_RATED' };

/** An average to one decimal; null without ratings. */
export function riderAverage(average: number | null | undefined): number | null {
  return average == null ? null : Math.round(average * 10) / 10;
}

/** What a rider may know about their own ratings: never a single one. */
export async function ratingShownToRider(prisma: PrismaService, partnerId: string) {
  const stats = await prisma.riderRating.aggregate({
    where: { partnerId, removedAt: null },
    _avg: { rating: true },
    _count: { _all: true },
  });
  const count = stats._count._all;
  return count < MIN_RATINGS_SHOWN_TO_RIDER
    ? { average: null, count: null }
    : { average: riderAverage(stats._avg.rating), count };
}

/**
 * Customers rating the rider of a food delivery (decided 16 Dec 2026): 1 to 5
 * stars and an optional comment, once per delivery, within 7 days. Riders see
 * only their average, admins see everything, and nothing automatic follows.
 * A removed rating keeps its row, so it can't be given again.
 */
@Injectable()
export class RiderRatingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Whether the customer can rate this order's rider, and what they gave. */
  async state(orderId: string, customerId: string) {
    const { delivery, rateBy } = await this.find(orderId, customerId);
    if (!delivery || !rateBy) return { canRate: false, rateBy: null, rating: null };

    const given = delivery.riderRating;
    return {
      canRate: !given && this.now() <= rateBy,
      rateBy,
      rating:
        given && !given.removedAt
          ? { rating: given.rating, comment: given.comment, createdAt: given.createdAt }
          : null,
    };
  }

  async rate(orderId: string, customerId: string, dto: RateRiderDto) {
    const { delivery, rateBy } = await this.find(orderId, customerId);
    if (!delivery?.partnerId || !rateBy) {
      throw new ForbiddenException({
        message: 'You can rate the rider once your food order has been delivered',
        code: 'RATING_NOT_ALLOWED',
      });
    }
    if (delivery.riderRating) throw new ConflictException(ALREADY_RATED);
    if (this.now() > rateBy) {
      throw new ConflictException({
        message: 'A rider can be rated for 7 days after the delivery',
        code: 'RATING_CLOSED',
      });
    }

    try {
      const saved = await this.prisma.riderRating.create({
        data: {
          deliveryId: delivery.id,
          partnerId: delivery.partnerId,
          userId: customerId,
          rating: dto.rating,
          comment: dto.comment?.trim() || null,
        },
      });
      return {
        canRate: false,
        rateBy,
        rating: { rating: saved.rating, comment: saved.comment, createdAt: saved.createdAt },
      };
    } catch (error) {
      // Two taps at once: the delivery's unique rating lets only one in.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(ALREADY_RATED);
      }
      throw error;
    }
  }

  async myRating(staffId: string) {
    return ratingShownToRider(this.prisma, await this.partnerId(staffId));
  }

  /** Admins: every rating of a rider that hasn't been removed. */
  async listForPartner(staffId: string, query: ListRiderRatingsQueryDto) {
    const partnerId = await this.partnerId(staffId);
    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 50);
    const where = { partnerId, removedAt: null };

    const [rows, total] = await Promise.all([
      this.prisma.riderRating.findMany({
        where,
        include: {
          delivery: { select: { orderId: true } },
          user: { select: { id: true, fullName: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.riderRating.count({ where }),
    ]);

    return {
      data: rows.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
        orderId: r.delivery.orderId,
        customer: r.user,
      })),
      page,
      pageSize,
      hasMore: page * pageSize < total,
      total,
    };
  }

  /** Admin moderation. */
  async remove(id: string) {
    const removed = await this.prisma.riderRating.updateMany({
      where: { id, removedAt: null },
      data: { removedAt: this.now(), comment: null },
    });
    if (removed.count === 0) throw new NotFoundException('Rating not found');
    return { deleted: true };
  }

  // `rateBy` is null when this order's delivery can't be rated at all.
  private async find(orderId: string, customerId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId },
      select: {
        type: true,
        status: true,
        delivery: {
          select: { id: true, partnerId: true, status: true, verifiedAt: true, riderRating: true },
        },
      },
    });
    if (!order) throw new NotFoundException('Order not found');

    const { delivery } = order;
    const rateable =
      order.type === OrderType.FOOD &&
      order.status === OrderStatus.DELIVERED &&
      delivery?.status === DeliveryStatus.DELIVERED &&
      !!delivery.partnerId;
    return {
      delivery,
      rateBy:
        rateable && delivery?.verifiedAt
          ? new Date(delivery.verifiedAt.getTime() + RATING_WINDOW_MS)
          : null,
    };
  }

  private async partnerId(staffId: string): Promise<string> {
    const profile = await this.prisma.deliveryPartnerProfile.findUnique({
      where: { staffUserId: staffId },
      select: { id: true },
    });
    if (!profile) throw new NotFoundException('Delivery partner not found');
    return profile.id;
  }

  // Replaced in tests.
  private now(): Date {
    return new Date();
  }
}
