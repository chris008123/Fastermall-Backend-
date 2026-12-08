import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LaundryStatus } from '@prisma/client';
import { SettingsService } from '../settings/settings.service';
import { PaymentsService } from '../payments/payments.service';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { JOBS_RUN_EVENT } from '../jobs/jobs.service';
import { PrismaService } from '../../database/prisma.service';
import { CreateLaundryOrderDto } from './dto/create-laundry-order.dto';
import { UpdateLaundryStatusDto } from './dto/update-laundry-status.dto';
import { isUniqueViolation } from '../../shared/utils/idempotency';
import { laundrySplit } from './settlement';
import {
  DEFAULT_LAUNDRY_PICKUP_CUTOFF_HOUR,
  eveningOf,
  laundryPickupWindow,
  laundryReturnWindow,
  withLaundryWindows,
} from '../../shared/utils/laundry-windows';
import {
  AddressesService,
  formatAddressLabel,
} from '../addresses/addresses.service';

// The original in-house laundry. Existing catalog, orders and laundry staff
// without a vendor belong to it (see the multivendor migration).
export const DEFAULT_LAUNDRY_VENDOR_ID = 'fastermall-laundry';

export type LaundryRequester = { userId: string; role?: string };

// The vendor settlement is between Fastermall and the vendor: customers
// never see it.
function forCustomer<T extends object>(order: T) {
  const { commissionRate, commissionAmount, vendorEarning, ...rest } = order as T & {
    commissionRate?: unknown;
    commissionAmount?: unknown;
    vendorEarning?: unknown;
  };
  void commissionRate;
  void commissionAmount;
  void vendorEarning;
  return rest;
}

// How often the unpaid-laundry sweep runs, and how long a started (but
// unfinished) online payment is given. Same as marketplace and food orders.
const EXPIRY_SWEEP_MS = 5 * 60 * 1000;
const DEFAULT_STARTED_PAYMENT_MINUTES = 120;

@Injectable()
export class LaundryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LaundryService.name);
  private sweepTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    private readonly addresses: AddressesService,
    @Optional() private readonly settings?: SettingsService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly payments?: PaymentsService,
  ) {}

  /** The current time. A method so tests can pin it. */
  protected now() {
    return new Date();
  }

  onModuleInit() {
    this.sweepTimer = setInterval(() => {
      this.expireUnpaidOrders().catch((e) =>
        this.logger.error(`Unpaid-laundry sweep failed: ${(e as Error).message}`),
      );
    }, EXPIRY_SWEEP_MS);
    this.sweepTimer.unref();
  }

  /** Also run at startup and by an outside scheduler (see JobsService). */
  @OnEvent(JOBS_RUN_EVENT)
  runScheduledJobs() {
    return this.expireUnpaidOrders();
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /**
   * Cancels laundry orders nobody paid for, the same way marketplace and food
   * orders expire:
   * - no payment started: after ORDER_PAYMENT_TIMEOUT_MINUTES (default 30)
   * - an online payment started but never finished: after
   *   ORDER_STARTED_PAYMENT_TIMEOUT_MINUTES (default 2 hours)
   * Only orders still waiting for pickup are touched; paid orders and legacy
   * cash orders never are. Nothing was collected yet, so there is nothing to
   * hand back; the customer is told.
   */
  async expireUnpaidOrders(now = new Date()): Promise<number> {
    const idleMinutes = this.config?.get<number>('orders.paymentTimeoutMinutes') ?? 30;
    const idleCutoff = new Date(now.getTime() - idleMinutes * 60_000);
    const startedMinutes =
      this.config?.get<number>('orders.startedPaymentTimeoutMinutes') ?? DEFAULT_STARTED_PAYMENT_MINUTES;
    const startedCutoff = new Date(now.getTime() - startedMinutes * 60_000);

    const stale = await this.prisma.laundryOrder.findMany({
      where: {
        status: LaundryStatus.PICKUP_REQUESTED,
        OR: [
          {
            createdAt: { lt: idleCutoff },
            OR: [
              { payment: { is: null } },
              { payment: { is: { reference: null, method: { not: 'CASH' }, status: { not: 'SUCCESSFUL' } } } },
            ],
          },
          {
            createdAt: { lt: startedCutoff },
            payment: { is: { method: { not: 'CASH' }, status: { not: 'SUCCESSFUL' } } },
          },
        ],
      },
      select: { id: true },
      take: 200,
    });

    let cancelled = 0;
    for (const { id } of stale) {
      // Conditional, so a payment landing at the same moment wins.
      const flipped = await this.prisma.laundryOrder.updateMany({
        where: {
          id,
          status: LaundryStatus.PICKUP_REQUESTED,
          OR: [{ payment: { is: null } }, { payment: { is: { status: { not: 'SUCCESSFUL' } } } }],
        },
        data: { status: LaundryStatus.CANCELLED },
      });
      if (flipped.count !== 1) continue;
      cancelled++;
      const order = await this.prisma.laundryOrder.findUnique({ where: { id } });
      if (order) this.events.emit('laundry.status.updated', order);
    }
    if (cancelled > 0) this.logger.log(`Expired ${cancelled} unpaid laundry order(s)`);
    return cancelled;
  }

  /**
   * One vendor's active services. Without a vendor id: Fastermall Laundry,
   * which is what GET /laundry/catalog always returned (older apps).
   */
  async getCatalog(vendorId: string = DEFAULT_LAUNDRY_VENDOR_ID) {
    return this.prisma.laundryCatalogItem.findMany({
      where: { isActive: true, vendorId },
      orderBy: { name: 'asc' },
    });
  }

  /** The vendor a laundry staff member works for (null vendor = Fastermall). */
  async staffVendorId(staffUserId: string) {
    const staff = await this.prisma.staffUser.findUnique({
      where: { id: staffUserId },
      select: { laundryVendorId: true },
    });
    return staff?.laundryVendorId ?? DEFAULT_LAUNDRY_VENDOR_ID;
  }

  async createOrder(
    customerId: string,
    dto: CreateLaundryOrderDto,
    idempotencyKey?: string,
  ) {
    // A retry of a request we already handled gets the original order back.
    if (idempotencyKey) {
      const existing = await this.findByIdempotencyKey(customerId, idempotencyKey);
      if (existing) return forCustomer(withLaundryWindows(existing));
    }

    // Maintenance mode (admin setting) stops new laundry orders.
    await this.settings?.assertOrderingOpen();

    // A saved address is copied onto the order, so later edits to it don't
    // change where an existing order is collected from.
    const addressLabel = dto.addressId
      ? formatAddressLabel(
          await this.addresses.getOwned(customerId, dto.addressId),
        )
      : dto.addressLabel;

    const catalogIds = dto.items.map((item) => item.catalogItemId);

    const catalogItems = await this.prisma.laundryCatalogItem.findMany({
      where: {
        id: { in: catalogIds },
        isActive: true,
      },
    });

    if (catalogItems.length !== new Set(catalogIds).size) {
      throw new NotFoundException(
        'One or more laundry catalog items were not found',
      );
    }

    // One vendor washes the whole order.
    const vendorIds = [...new Set(catalogItems.map((item) => item.vendorId))];
    if (vendorIds.length > 1) {
      throw new BadRequestException({
        message: 'A laundry order can only use one laundry vendor',
        code: 'MIXED_LAUNDRY_VENDORS',
      });
    }
    const vendorId = vendorIds[0];
    if (dto.vendorId && dto.vendorId !== vendorId) {
      throw new BadRequestException({
        message: 'These items are not from the chosen laundry vendor',
        code: 'WRONG_LAUNDRY_VENDOR',
      });
    }
    const vendor = await this.prisma.laundryVendor.findUnique({
      where: { id: vendorId },
      select: { status: true, isOpen: true, name: true, commissionRate: true },
    });
    if (!vendor || vendor.status !== 'APPROVED') {
      throw new NotFoundException('Laundry vendor not found');
    }
    if (!vendor.isOpen) {
      throw new ConflictException({
        message: `${vendor.name} is not taking orders right now`,
        code: 'LAUNDRY_VENDOR_CLOSED',
      });
    }

    const catalogMap = new Map(
      catalogItems.map((item) => [item.id, item]),
    );

    const laundryItems = dto.items.map((item) => {
      const catalogItem = catalogMap.get(item.catalogItemId);

      if (!catalogItem) {
        throw new NotFoundException(
          `Laundry catalog item ${item.catalogItemId} not found`,
        );
      }

      const unitPrice = Number(catalogItem.unitPrice);
      const lineTotal = unitPrice * item.quantity;

      return {
        catalogItemId: catalogItem.id,
        description: catalogItem.name,
        quantity: item.quantity,
        unitPrice,
        lineTotal,
      };
    });

    const laundryTotal = laundryItems.reduce(
      (sum, item) => sum + item.lineTotal,
      0,
    );

    const pickupFee = this.settings ? await this.settings.get('laundryPickupFee') : 5;
    const deliveryFee = dto.pickupMode?.toLowerCase() === 'pickup' ? pickupFee : 0;

    const totalAmount = laundryTotal + deliveryFee;

    // Collection and return happen only 5–8 PM: collected this evening (or
    // the next, after the cut-off) and returned the evening after. Times the
    // app sends are ignored.
    const cutoffHour = this.settings
      ? await this.settings.get('laundryPickupCutoffHour')
      : DEFAULT_LAUNDRY_PICKUP_CUTOFF_HOUR;
    const pickupWindow = laundryPickupWindow(this.now(), cutoffHour);
    const returnWindow = laundryReturnWindow(pickupWindow);

    let order;
    try {
      order = await this.prisma.laundryOrder.create({
        data: {
          customerId,
          idempotencyKey,
          vendorId,
          addressLabel,
          instructions: dto.instructions,
          pickupMode: dto.pickupMode,
          pickupAt: pickupWindow.start,
          deliverAt: returnWindow.start,
          estimatedKg: dto.estimatedKg
            ? Number(dto.estimatedKg)
            : undefined,
          laundryTotal,
          deliveryFee,
          totalAmount,
          // The vendor's share, at the rate in force now (see settlement.ts).
          ...laundrySplit(laundryTotal, vendor.commissionRate == null ? 0 : Number(vendor.commissionRate)),
          items: {
            create: laundryItems,
          },
        },
        include: {
          items: {
            include: {
              catalogItem: true,
            },
          },
        },
      });
    } catch (error) {
      // Two retries with the same key arrived together and the other won.
      if (idempotencyKey && isUniqueViolation(error)) {
        const existing = await this.findByIdempotencyKey(customerId, idempotencyKey);
        if (existing) return forCustomer(withLaundryWindows(existing));
      }
      throw error;
    }

    this.events.emit('laundry.created', order);

    return forCustomer(withLaundryWindows(order));
  }

  private findByIdempotencyKey(customerId: string, idempotencyKey: string) {
    return this.prisma.laundryOrder.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
      include: { items: { include: { catalogItem: true } } },
    });
  }

  // Newest first; `take` limits it to the newest N, otherwise every order.
  async findMyOrders(customerId: string, take?: number) {
    const orders = await this.prisma.laundryOrder.findMany({
      where: { customerId },
      ...(take ? { take } : {}),
      include: { items: true, vendor: { select: { id: true, name: true, logoUrl: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return orders.map((o) => forCustomer(withLaundryWindows(o)));
  }

  private async getOrThrow(id: string) {
    const order = await this.prisma.laundryOrder.findUnique({
      where: { id },
      include: { items: true, vendor: { select: { id: true, name: true, logoUrl: true } } },
    });
    if (!order) throw new NotFoundException('Laundry order not found');
    return order;
  }

  // Who may see / work on an order: admins any; laundry staff only their own
  // vendor's; customers only their own. Anything else answers "not found",
  // so ids can't be probed.
  private async assertCanSee(
    order: { customerId: string; vendorId: string | null },
    requester: LaundryRequester,
  ) {
    if (requester.role === 'ADMIN') return;
    if (requester.role === 'LAUNDRY_STAFF') {
      const vendorId = await this.staffVendorId(requester.userId);
      if ((order.vendorId ?? DEFAULT_LAUNDRY_VENDOR_ID) === vendorId) return;
    } else if (order.customerId === requester.userId) {
      return;
    }
    throw new NotFoundException('Laundry order not found');
  }

  async findOne(id: string, requester: LaundryRequester) {
    const order = await this.getOrThrow(id);
    await this.assertCanSee(order, requester);
    const shown = withLaundryWindows(order);
    return requester.role === 'ADMIN' || requester.role === 'LAUNDRY_STAFF' ? shown : forCustomer(shown);
  }

  /**
   * Laundry staff: their vendor's orders. Admins: every order, or one
   * vendor's with ?vendorId. Newest first, optionally by status.
   */
  async staffOrders(
    requester: LaundryRequester,
    query: { status?: string; vendorId?: string; date?: string } = {},
  ) {
    const vendorId =
      requester.role === 'ADMIN' ? query.vendorId : await this.staffVendorId(requester.userId);

    // ?date=YYYY-MM-DD: that evening's run sheet, the orders to collect or
    // to bring back between 5 and 8 PM, in order of collection then return.
    let evening: Date | undefined;
    if (query.date !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date) || Number.isNaN(new Date(`${query.date}T00:00:00Z`).getTime())) {
        throw new BadRequestException('date must be YYYY-MM-DD');
      }
      evening = eveningOf(new Date(`${query.date}T00:00:00Z`)).start;
    }

    const orders = await this.prisma.laundryOrder.findMany({
      where: {
        ...(vendorId ? { vendorId } : {}),
        ...(query.status ? { status: query.status as any } : {}),
        ...(evening ? { OR: [{ pickupAt: evening }, { deliverAt: evening }] } : {}),
      },
      include: { items: true, customer: { select: { id: true, fullName: true, phone: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return orders.map((o) => ({
      ...withLaundryWindows(o),
      ...(evening ? { runSheet: o.pickupAt?.getTime() === evening.getTime() ? 'COLLECT' : 'RETURN' } : {}),
    }));
  }

  /**
   * The customer cancels their own laundry order (POST
   * /laundry/orders/:id/cancel). Allowed until the clothes are collected:
   * the order is still PICKUP_REQUESTED and no rider has picked them up. A
   * rider already on the way is told. What was paid online is refunded
   * automatically; if the provider refuses, the order stays cancelled and the
   * payment is left SUCCESSFUL for an admin to refund (`refund:
   * "PENDING_ADMIN"`), the same as marketplace and food orders.
   */
  async cancelByCustomer(id: string, userId: string) {
    const order = await this.prisma.laundryOrder.findFirst({
      where: { id, customerId: userId },
      include: { payment: true, delivery: true },
    });
    if (!order) throw new NotFoundException('Laundry order not found');

    const collected = !!order.delivery && !['ASSIGNED', 'EN_ROUTE_TO_PICKUP', 'FAILED'].includes(order.delivery.status);
    if (order.status !== LaundryStatus.PICKUP_REQUESTED || collected) {
      throw new ConflictException({
        message:
          order.status === LaundryStatus.CANCELLED
            ? 'This laundry order is already cancelled'
            : 'Your laundry has already been collected, so it can’t be cancelled in the app. Contact support for help.',
        code: 'ORDER_NOT_CANCELLABLE',
      });
    }

    let takenBy: string | null = null;
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.laundryOrder.updateMany({
        where: { id, status: LaundryStatus.PICKUP_REQUESTED },
        data: { status: LaundryStatus.CANCELLED },
      });
      if (flipped.count !== 1) return false;
      // Only a pickup not yet made; one picked up meanwhile stops the cancel.
      const stopped = await tx.delivery.updateMany({
        where: { laundryOrderId: id, status: { in: ['ASSIGNED', 'EN_ROUTE_TO_PICKUP'] } },
        data: { status: 'FAILED', failureReason: 'Cancelled by the customer before collection' },
      });
      const delivery = await tx.delivery.findUnique({
        where: { laundryOrderId: id },
        select: { status: true, claimedByStaffId: true, partner: { select: { staffUserId: true } } },
      });
      if (delivery && delivery.status !== 'FAILED') throw new ConflictException({
        message: 'Your laundry has just been collected, so it can’t be cancelled in the app. Contact support for help.',
        code: 'ORDER_NOT_CANCELLABLE',
      });
      if (stopped.count === 1) takenBy = delivery?.partner?.staffUserId ?? delivery?.claimedByStaffId ?? null;
      return true;
    });
    if (!cancelled) {
      throw new ConflictException({ message: 'This order just changed. Refresh and try again.', code: 'ORDER_CHANGED' });
    }
    if (takenBy && order.delivery) {
      this.events.emit('delivery.cancelled', { deliveryId: order.delivery.id, laundryOrderId: id, staffUserId: takenBy });
    }

    const fresh = await this.prisma.laundryOrder.findUnique({ where: { id } });
    if (fresh) this.events.emit('laundry.status.updated', { ...fresh, cancelledByCustomer: true });

    let refund: 'NOT_PAID' | 'REFUNDED' | 'PENDING_ADMIN' = 'NOT_PAID';
    if (order.payment?.status === 'SUCCESSFUL') {
      try {
        if (!this.payments) throw new Error('Payments unavailable');
        await this.payments.refund(order.payment.id, `customer:${userId}`, 'Laundry cancelled by the customer');
        refund = 'REFUNDED';
      } catch (error) {
        this.logger.warn(`Laundry ${id}: automatic refund failed, left for an admin (${(error as Error).message})`);
        refund = 'PENDING_ADMIN';
        this.events.emit('order.refund.failed', {
          laundryOrderId: id,
          paymentId: order.payment.id,
          amount: String(order.payment.amount),
          reason: (error as Error).message,
        });
      }
    }
    return { id, status: LaundryStatus.CANCELLED, refund };
  }

  // Staff only: moves an order through the pickup -> wash -> deliver pipeline.
  // Laundry staff can only move their own vendor's orders.
  async updateStatus(id: string, dto: UpdateLaundryStatusDto, requester?: LaundryRequester) {
    const order = await this.getOrThrow(id);
    if (requester) await this.assertCanSee(order, requester);
    if (order.status === LaundryStatus.CANCELLED) {
      throw new ConflictException({
        message: 'This laundry order was cancelled.',
        code: 'LAUNDRY_ORDER_CANCELLED',
      });
    }
    const updated = await this.prisma.laundryOrder.update({
      where: { id },
      data: { status: dto.status },
    });
    // Saving the same status again is not news for the customer.
    if (updated.status !== order.status) {
      this.events.emit('laundry.status.updated', updated);
    }
    return updated;
  }
}
