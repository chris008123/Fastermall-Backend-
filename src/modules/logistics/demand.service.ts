import { Injectable } from '@nestjs/common';
import { DeliveryStatus, OrderType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DISPATCH_READY } from '../../shared/utils/dispatch-ready';

const HOUR_MS = 60 * 60 * 1000;
const BUSY_HOURS_DAYS = 28;
const CACHE_MS = 60_000;
const TOP_VENDORS = 10;

/**
 * Where the food work is right now, for delivery partners deciding where to
 * wait (the "demand map" request, 2 Dec 2026).
 *
 * Live location was removed and restaurants have no map coordinates, so this
 * is a board rather than a map: the busiest restaurants in the last hour
 * (paid orders), jobs waiting for a rider at each, and the usual busy hours
 * from the last four weeks. No customer data and no addresses: only
 * restaurant names and counts. Cached for a minute, as every online partner
 * may poll it.
 */
@Injectable()
export class DemandService {
  private cache?: { at: number; value: unknown };

  constructor(private readonly prisma: PrismaService) {}

  /** The current time. A method so tests can pin it. */
  protected now() {
    return new Date();
  }

  async board() {
    const now = this.now();
    if (this.cache && now.getTime() - this.cache.at < CACHE_MS) return this.cache.value;

    const since = new Date(now.getTime() - HOUR_MS);
    const busySince = new Date(now.getTime() - BUSY_HOURS_DAYS * 24 * HOUR_MS);

    const [recent, waiting, hours] = await Promise.all([
      this.prisma.order.findMany({
        where: { type: OrderType.FOOD, createdAt: { gte: since }, payment: { is: { status: 'SUCCESSFUL' } } },
        select: { items: { select: { menuItem: { select: { vendorId: true } } }, take: 1 } },
      }),
      this.prisma.delivery.findMany({
        where: {
          partnerId: null,
          claimedByStaffId: null,
          status: DeliveryStatus.ASSIGNED,
          order: { type: OrderType.FOOD },
          AND: [DISPATCH_READY],
        },
        select: { order: { select: { items: { select: { menuItem: { select: { vendorId: true } } }, take: 1 } } } },
      }),
      this.prisma.$queryRaw<{ hour: number; orders: number }[]>`
        SELECT EXTRACT(HOUR FROM "createdAt")::int AS hour, COUNT(*)::int AS orders
        FROM orders
        WHERE type = 'FOOD' AND "createdAt" >= ${busySince}
        GROUP BY 1`,
    ]);

    const tally = new Map<string, { ordersLastHour: number; waitingJobs: number }>();
    const bump = (vendorId: string | undefined, key: 'ordersLastHour' | 'waitingJobs') => {
      if (!vendorId) return;
      const row = tally.get(vendorId) ?? { ordersLastHour: 0, waitingJobs: 0 };
      row[key]++;
      tally.set(vendorId, row);
    };
    for (const o of recent) bump(o.items[0]?.menuItem?.vendorId, 'ordersLastHour');
    for (const d of waiting) bump(d.order?.items[0]?.menuItem?.vendorId, 'waitingJobs');

    const vendors = tally.size
      ? await this.prisma.foodVendor.findMany({
          where: { id: { in: [...tally.keys()] } },
          select: { id: true, name: true, location: true, imageUrl: true },
        })
      : [];
    const busiestVendors = vendors
      .map((v) => ({ vendorId: v.id, name: v.name, location: v.location, imageUrl: v.imageUrl, ...tally.get(v.id)! }))
      .sort((a, b) => b.waitingJobs - a.waitingJobs || b.ordersLastHour - a.ordersLastHour || a.name.localeCompare(b.name))
      .slice(0, TOP_VENDORS);

    // All 24 hours (Ghana time = UTC), as the average food orders per day.
    const perHour = new Map(hours.map((h) => [Number(h.hour), Number(h.orders)]));
    const busyHours = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      averageOrders: Math.round(((perHour.get(hour) ?? 0) / BUSY_HOURS_DAYS) * 10) / 10,
    }));

    const value = {
      generatedAt: now.toISOString(),
      openJobs: waiting.length,
      ordersLastHour: recent.length,
      busiestVendors,
      busyHours,
    };
    this.cache = { at: now.getTime(), value };
    return value;
  }
}
