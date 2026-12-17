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
import { SettingsService } from '../settings/settings.service';
import { PaymentsService } from '../payments/payments.service';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { JOBS_RUN_EVENT } from '../jobs/jobs.service';
import { DeliveryStatus, MassClass, OrderStatus, OrderType, Prisma } from '@prisma/client';
import { commitmentFee, commitmentSettings } from './commitment';
import { preOrderWindow } from './preorder-window';
import { assertBalancePaid } from './balance-gate';
import { PREORDER_DELIVERY_WITHIN_MS, PREORDER_PAY_GRACE_MS, PREORDER_PAY_WITHIN_MS } from '../preorders/preorder-payment';
import { PrismaService } from '../../database/prisma.service';
import { MarketplaceService } from '../marketplace/marketplace.service';
import { resolveChoices } from '../marketplace/product-attributes.service';
import { FoodService } from '../food/food.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { CreateDirectPreOrderDto } from './dto/create-direct-preorder.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { checkOrderStatusChange } from './order-status-rules';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { isUniqueViolation } from '../../shared/utils/idempotency';
import {
  AddressesService,
  formatAddressLabel,
} from '../addresses/addresses.service';
import {
  encryptDeliveryCode,
  decryptDeliveryCode,
} from '../../shared/utils/delivery-code-encryption';
import {
  SAFE_DELIVERY_SELECT,
  stripDeliverySecrets,
} from '../../shared/utils/delivery-secrets';
import { normalizeOrderPaymentMethod } from '../payments/payment-methods';
import { lineKey, OptionChoice, priceWithOptions } from '../food/menu-options';
import {
  allowedWindows,
  CHECKOUT_WINDOW_CHOICES,
  DeliveryDayRules,
  openWindowsFrom,
  DeliveryWindow,
  presentWindow,
  windowStartingAt,
} from '../../shared/utils/delivery-windows';

/** 'preorder.scheduled': a pre-order's fee is paid and its date is fixed. */
export interface PreOrderScheduledEvent {
  orderId: string;
  customerId: string;
  window: ReturnType<typeof presentWindow>;
}

type ProductToOrder = Parameters<typeof resolveChoices>[0] & { sizes?: { id: string; label: string; stock: number }[] };

/** The size the customer must pick when the product has sizes, else null. */
function pickSize(product: ProductToOrder, sizeId?: string) {
  const sizes = product.sizes ?? [];
  if (!sizes.length && !sizeId) return null;
  if (!sizeId) {
    throw new BadRequestException({ message: `Choose a size for ${product.name}`, code: 'SIZE_REQUIRED' });
  }
  const size = sizes.find((s) => s.id === sizeId);
  if (!size) {
    throw new BadRequestException({ message: `That size of ${product.name} is no longer available`, code: 'SIZE_NOT_FOUND' });
  }
  return size;
}

/** The order line's `attributes`: what was chosen, left out for a simple product. */
function choicesOf(product: ProductToOrder, optionIds?: string[]): { attributes?: Prisma.InputJsonValue } {
  const chosen = resolveChoices(product, optionIds);
  return chosen.length ? { attributes: chosen as unknown as Prisma.InputJsonValue } : {};
}

// Largest quantity of one product/menu item in a single order.
const MAX_LINE_QUANTITY = 100;
// How often the unpaid-order sweep runs.
const EXPIRY_SWEEP_MS = 5 * 60 * 1000;
// An online payment that was started but never finished is expired after
// ORDER_STARTED_PAYMENT_TIMEOUT_MINUTES (default 2 hours).
const DEFAULT_STARTED_PAYMENT_MINUTES = 120;
// Most unpaid orders a customer may have open (ORDER_MAX_UNPAID).
const DEFAULT_MAX_UNPAID_ORDERS = 2;

// An order still waiting for its online payment (legacy cash orders excluded).
const AWAITING_PAYMENT: Prisma.OrderWhereInput = {
  status: OrderStatus.PENDING,
  OR: [
    { payment: { is: null } },
    { payment: { is: { method: { not: 'CASH' }, status: { not: 'SUCCESSFUL' } } } },
  ],
};

// A delivery can be moved while the order is still being prepared and the
// rider has not picked it up yet.
const RESCHEDULABLE_ORDER_STATUSES: OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PREPARING,
];
const RESCHEDULABLE_DELIVERY_STATUSES: DeliveryStatus[] = [
  DeliveryStatus.ASSIGNED,
  DeliveryStatus.EN_ROUTE_TO_PICKUP,
  DeliveryStatus.PAY_VENDOR,
];

type WindowFields = {
  deliveryWindowStart?: Date | null;
  deliveryWindowEnd?: Date | null;
};

/** Adds `deliveryWindow` ({ slot, start, end, label }, or null) to an order. */
export function withDeliveryWindow<T extends WindowFields>(order: T) {
  const window = order.deliveryWindowStart ? windowStartingAt(order.deliveryWindowStart) : null;
  return { ...order, deliveryWindow: window ? presentWindow(window) : null };
}

@Injectable()
export class OrdersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrdersService.name);
  private sweepTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly marketplace: MarketplaceService,
    private readonly food: FoodService,
    private readonly events: EventEmitter2,
    private readonly config: ConfigService,
    private readonly addresses: AddressesService,
    @Optional() private readonly settings?: SettingsService,
    @Optional() private readonly payments?: PaymentsService,
  ) {}

  /**
   * The customer cancels their own marketplace or food order (POST
   * /orders/:id/cancel). Allowed until the vendor starts preparing it
   * (PENDING or CONFIRMED); stock goes back and a partner already assigned is
   * told. What was paid online is refunded automatically, except the
   * delivery fee of a marketplace commitment order: that is the customer's
   * commitment and is kept (decided 3 Dec 2026). If the provider refuses a
   * refund, the order stays cancelled and the payment is left SUCCESSFUL so
   * an admin can refund it from the console (`refund: "PENDING_ADMIN"`).
   */
  async cancelByCustomer(id: string, userId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, customerId: userId },
      include: { items: true, payment: true, balancePayment: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    const cancellable: OrderStatus[] = [OrderStatus.PENDING, OrderStatus.CONFIRMED];
    if (!cancellable.includes(order.status)) {
      throw new ConflictException({
        message:
          order.status === OrderStatus.CANCELLED
            ? 'This order is already cancelled'
            : 'This order is already being prepared, so it can’t be cancelled in the app. Contact support for help.',
        code: 'ORDER_NOT_CANCELLABLE',
      });
    }

    const commitment = Number(order.amountDueOnDelivery) > 0;
    const cancelled = await this.cancelAndRestock(order, cancellable);
    if (!cancelled) {
      throw new ConflictException({ message: 'This order just changed. Refresh and try again.', code: 'ORDER_CHANGED' });
    }
    const feeKept = commitment && order.payment?.status === 'SUCCESSFUL';
    if (feeKept) {
      await this.prisma.order.update({ where: { id }, data: { feeForfeited: true } });
    }

    const fresh = await this.prisma.order.findUnique({
      where: { id },
      include: { items: { include: { product: true, menuItem: true } }, payment: true, delivery: true },
    });
    if (fresh) this.events.emit('order.status.updated', fresh);

    const refund = await this.refundPaid(
      id,
      [commitment ? null : order.payment, order.balancePayment],
      `customer:${userId}`,
      'Cancelled by the customer',
    );

    return {
      id,
      status: OrderStatus.CANCELLED,
      refund,
      // Commitment orders: the delivery fee is not refunded.
      ...(feeKept ? { deliveryFeeKept: String(order.payment!.amount) } : {}),
    };
  }

  /**
   * The customer refused a marketplace commitment order (at the door, or by
   * phone before it went out). Unlike an admin cancel, this is the customer's
   * doing, so the delivery fee they paid is their commitment and is kept. The
   * items come back into stock and anything paid for the items is refunded.
   * POST /orders/:id/refused (admins).
   */
  async markRefusedByCustomer(id: string, staffId: string, reason?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: { items: true, payment: true, balancePayment: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    if (order.type !== OrderType.MARKETPLACE || !(Number(order.amountDueOnDelivery) > 0)) {
      throw new ConflictException({
        message: 'Only marketplace orders paid on delivery can be marked as refused. Cancel this order instead.',
        code: 'NOT_COMMITMENT_ORDER',
      });
    }
    const refusable: OrderStatus[] = [OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.OUT_FOR_DELIVERY];
    if (!refusable.includes(order.status)) {
      throw new ConflictException({
        message:
          order.status === OrderStatus.PENDING
            ? 'The delivery fee has not been paid yet, so there is nothing to keep. Cancel this order instead.'
            : 'This order is already closed.',
        code: 'ORDER_NOT_REFUSABLE',
      });
    }

    const cancelled = await this.cancelAndRestock(order, refusable);
    if (!cancelled) {
      throw new ConflictException({ message: 'This order just changed. Reload it and try again.', code: 'ORDER_CHANGED' });
    }

    const note = reason?.trim() ? `Customer refused: ${reason.trim()}` : 'Customer refused the delivery';
    const feeKept = order.payment?.status === 'SUCCESSFUL';
    await this.prisma.order.update({ where: { id }, data: { feeForfeited: feeKept } });
    await this.prisma.delivery.updateMany({ where: { orderId: id, status: 'FAILED' }, data: { failureReason: note.slice(0, 500) } });

    const fresh = await this.prisma.order.findUnique({
      where: { id },
      include: { items: { include: { product: true, menuItem: true } }, payment: true, delivery: true },
    });
    if (fresh) this.events.emit('order.status.updated', fresh);

    // The items are normally unpaid at this point; if they were paid, they go back.
    const refund = await this.refundPaid(id, [order.balancePayment], `admin:${staffId}`, 'Customer refused the delivery');

    return {
      id,
      status: OrderStatus.CANCELLED,
      refusedByCustomer: true,
      deliveryFeeKept: feeKept ? String(order.payment!.amount) : '0',
      refund,
    };
  }

  /**
   * Refunds each of these payments that went through. Returns NOT_PAID when
   * none had, REFUNDED when all went back, or PENDING_ADMIN when the
   * provider refused one (admins are told and it shows under needsRefund).
   */
  private async refundPaid(
    orderId: string,
    payments: ({ id: string; status: string; amount: unknown } | null | undefined)[],
    actor: string,
    reason: string,
  ): Promise<'NOT_PAID' | 'REFUNDED' | 'PENDING_ADMIN'> {
    let result: 'NOT_PAID' | 'REFUNDED' | 'PENDING_ADMIN' = 'NOT_PAID';
    for (const payment of payments) {
      if (payment?.status !== 'SUCCESSFUL') continue;
      try {
        if (!this.payments) throw new Error('Payments unavailable');
        await this.payments.refund(payment.id, actor, reason);
        if (result === 'NOT_PAID') result = 'REFUNDED';
      } catch (error) {
        this.logger.warn(`Order ${orderId}: automatic refund failed, left for an admin (${(error as Error).message})`);
        result = 'PENDING_ADMIN';
        this.events.emit('order.refund.failed', {
          orderId,
          paymentId: payment.id,
          amount: String(payment.amount),
          reason: (error as Error).message,
        });
      }
    }
    return result;
  }

  /** Refuses a new order while the customer already has too many unpaid ones. */
  private async assertUnpaidOrderRoom(customerId: string) {
    const limit = this.config.get<number>('orders.maxUnpaidOrders') ?? DEFAULT_MAX_UNPAID_ORDERS;
    // Pre-order orders have their own 48-hour limit and don't count here.
    const open = await this.prisma.order.count({ where: { customerId, preOrderId: null, ...AWAITING_PAYMENT } });
    if (open >= limit) {
      throw new ConflictException({
        message: `You already have ${open} order${open === 1 ? '' : 's'} waiting for payment. Pay for or cancel one before placing another.`,
        code: 'TOO_MANY_UNPAID_ORDERS',
        limit,
      });
    }
  }

  /** The current time. A method so tests can pin it. */
  protected now() {
    return new Date();
  }

  onModuleInit() {
    this.sweepTimer = setInterval(() => {
      this.runScheduledJobs().catch((e) =>
        this.logger.error(`Unpaid-order sweep failed: ${(e as Error).message}`),
      );
    }, EXPIRY_SWEEP_MS);
    this.sweepTimer.unref();
  }

  /** Also run at startup and by an outside scheduler (see JobsService). */
  @OnEvent(JOBS_RUN_EVENT)
  async runScheduledJobs() {
    await this.dateMissedPreOrders().catch((e) => this.logger.error(`Could not look for undated pre-orders: ${(e as Error).message}`));
    return this.expireUnpaidOrders();
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  // Same product/menu item listed twice is one line with the summed quantity,
  // so a stock check can't be dodged by splitting a quantity across lines.
  // A customisable food item is "the same" only with the same choices: Gɔbɛ
  // with egg and Gɔbɛ with sausage stay two lines.
  private mergeItems(
    items: CreateOrderDto['items'],
    key: 'productId' | 'menuItemId',
  ) {
    const merged = new Map<
      string,
      { productId?: string; menuItemId?: string; sizeId?: string; optionIds?: string[]; quantity: number; options?: OptionChoice[] }
    >();
    for (const item of items) {
      const id = item[key];
      if (!id) {
        throw new BadRequestException(`Every item needs a ${key}`);
      }
      if (key === 'productId' && item.options?.length) {
        throw new BadRequestException('Marketplace products have no options');
      }
      if (key === 'menuItemId' && item.sizeId) {
        throw new BadRequestException('Food items have no sizes');
      }
      if (key === 'menuItemId' && item.optionIds?.length) {
        throw new BadRequestException('Food items have no product options');
      }
      // Two sizes (or colors...) of one product are two lines; the same
      // choices twice are one.
      const optionIds = [...new Set(item.optionIds ?? [])].sort();
      const lk = key === 'menuItemId' ? lineKey(id, item.options) : `${id}|${item.sizeId ?? ''}|${optionIds.join(',')}`;
      const line =
        merged.get(lk) ??
        (key === 'productId'
          ? { productId: id, ...(item.sizeId ? { sizeId: item.sizeId } : {}), ...(optionIds.length ? { optionIds } : {}), quantity: 0 }
          : { menuItemId: id, quantity: 0, options: item.options });
      line.quantity += item.quantity;
      if (line.quantity > MAX_LINE_QUANTITY) {
        throw new BadRequestException(
          `You can order at most ${MAX_LINE_QUANTITY} of one item`,
        );
      }
      merged.set(lk, line);
    }
    return [...merged.values()];
  }

  async createOrder(
    customerId: string,
    dto: CreateOrderDto,
    idempotencyKey?: string,
  ) {
    // A retry of a request we already handled gets the original order back,
    // so a timeout followed by a retry never creates a second order.
    const first = await this.orderWithKey(customerId, idempotencyKey);
    if (first) return first;

    // Maintenance mode (admin setting) stops new orders; retries above still
    // get their original order back.
    await this.settings?.assertOrderingOpen();

    // Unpaid orders hold stock and delivery windows, so a customer can only
    // have a couple open at once.
    await this.assertUnpaidOrderRoom(customerId);

    // A saved address is copied onto the order, so later edits to it don't
    // change where an existing order goes.
    const savedAddress = dto.addressId
      ? await this.addresses.getOwned(customerId, dto.addressId)
      : null;
    const addressLabel = savedAddress
      ? formatAddressLabel(savedAddress)
      : dto.addressLabel;

    if (dto.items.length === 0) {
      throw new BadRequestException(
        'An order must contain at least one item',
      );
    }

    // Cash was removed: any cash choice is refused before anything is saved.
    const paymentMethod = normalizeOrderPaymentMethod(dto.paymentMethod);

    const items = this.mergeItems(
      dto.items,
      dto.type === OrderType.MARKETPLACE ? 'productId' : 'menuItemId',
    );

    // dto.deliveryFee is still accepted (older app versions send it) but is
    // ignored: the fee is always read from the vendor on the server.
    let serverDeliveryFee = 0;

    let lineItems: {
      productId?: string;
      sizeId?: string;
      sizeLabel?: string;
      menuItemId?: string;
      quantity: number;
      unitPrice: number;
      selectedOptions?: Prisma.InputJsonValue;
      attributes?: Prisma.InputJsonValue;
    }[];

    // Weight classes of the products, for the commitment fee.
    let massClasses: MassClass[] = [];

    if (dto.type === OrderType.MARKETPLACE) {
      const ids = items.map((item) => item.productId as string);

      const products = await this.marketplace.getProductsByIds(ids);
      massClasses = products.map((p) => p.massClass);

      lineItems = items.map((item) => {
        const product = products.find(
          (product) => product.id === item.productId,
        );

        if (!product) {
          throw new NotFoundException(
            `Product ${item.productId} not found`,
          );
        }

        if (product.allowsPreOrder) {
          throw new BadRequestException({ message: `${product.name} is made to order. Pre-order it instead.`, code: 'PREORDER_ONLY' });
        }

        const choices = choicesOf(product, item.optionIds);

        // That size must have enough left. Every size costs the product price.
        const size = pickSize(product, item.sizeId);
        if (size) {
          if (size.stock < item.quantity) {
            throw new BadRequestException({
              message: size.stock > 0 ? `Only ${size.stock} left of ${product.name} in ${size.label}` : `${product.name} in ${size.label} has sold out`,
              code: 'SIZE_OUT_OF_STOCK',
            });
          }
          return {
            productId: product.id,
            sizeId: size.id,
            sizeLabel: size.label,
            quantity: item.quantity,
            unitPrice: Number(product.price),
            ...choices,
          };
        }

        if (product.stock < item.quantity) {
          throw new BadRequestException(
            `Insufficient stock for ${product.name}`,
          );
        }

        return {
          productId: product.id,
          quantity: item.quantity,
          unitPrice: Number(product.price),
          ...choices,
        };
      });
    } else {
      const ids = items.map((item) => item.menuItemId as string);

      const menuItems = await this.food.getMenuItemsByIds(ids);

      const vendorIds = [...new Set(menuItems.map((m) => m.vendorId))];
      if (vendorIds.length > 1) {
        throw new BadRequestException(
          'A food order can only contain items from one vendor',
        );
      }
      if (vendorIds.length === 1) {
        const vendor = await this.prisma.foodVendor.findUnique({
          where: { id: vendorIds[0] },
        });
        serverDeliveryFee = Number(vendor?.deliveryFee ?? 0);
      }

      lineItems = items.map((item) => {
        const menuItem = menuItems.find(
          (menuItem) => menuItem.id === item.menuItemId,
        );

        if (!menuItem) {
          throw new NotFoundException(
            `Menu item ${item.menuItemId} not found`,
          );
        }

        if (!menuItem.isAvailable) {
          throw new BadRequestException(
            `${menuItem.name} is currently unavailable`,
          );
        }

        // Base price plus the chosen options, from the menu (never from the
        // app). Throws a 400 for a missing required choice or a bad option.
        const { unitPrice, selectedOptions } = priceWithOptions(menuItem, item.options);

        return {
          menuItemId: menuItem.id,
          quantity: item.quantity,
          unitPrice,
          ...(selectedOptions
            ? { selectedOptions: selectedOptions as unknown as Prisma.InputJsonValue }
            : {}),
        };
      });
    }

    const subtotal = lineItems.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );

    // Marketplace commitment (admin switch): the customer pays only the
    // delivery fee now (the heaviest item's weight class, once, less the
    // seasonal discount) and the items by Mobile Money on delivery.
    const settings = this.settings ? await this.settings.getAll() : null;
    const commitment = dto.type === OrderType.MARKETPLACE && !!settings?.marketplaceCommitmentEnabled;

    // Food: the vendor's own fee. Marketplace: the commitment fee, or else
    // one flat fee from the admin settings (the app shows the same amount at
    // checkout). Always decided here, never by the client.
    const deliveryFee =
      dto.type === OrderType.FOOD
        ? serverDeliveryFee
        : commitment && settings
          ? commitmentFee(massClasses, settings).fee
          : dto.type === OrderType.MARKETPLACE
            ? settings
              ? settings.marketplaceDeliveryFee
              : Number(this.config.get<number>('orders.marketplaceDeliveryFee') ?? 0)
            : 0;

    // Pesewa sums, so 0.1 + 0.2 style drift never reaches a payment amount.
    const totalAmount = Math.round(subtotal * 100 + deliveryFee * 100) / 100;
    const amountDueOnDelivery = commitment ? Math.round(subtotal * 100) / 100 : 0;

    // Marketplace orders are delivered in a window the customer picked from
    // GET /orders/delivery-windows, or the earliest one when they didn't
    // (older apps). Food orders are delivered straight away.
    const window =
      dto.type === OrderType.MARKETPLACE ? await this.pickWindow(dto.deliveryWindowStart) : null;
    const windowCapacity = window ? (await this.windowRules()).capacity : 0;

    // Take the stock first, atomically (all lines or none). If anything
    // below fails, give it back.
    const reserved =
      dto.type === OrderType.MARKETPLACE
        ? lineItems.map((item) => ({
            productId: item.productId as string,
            ...(item.sizeId ? { sizeId: item.sizeId } : {}),
            quantity: item.quantity,
          }))
        : [];
    if (reserved.length > 0) {
      await this.marketplace.reserveStock(reserved);
    }
    const releaseReserved = async () => {
      if (reserved.length === 0) return;
      await this.marketplace
        .releaseStock(reserved)
        .catch((e) =>
          this.logger.error(`Could not release stock after failed order: ${(e as Error).message}`),
        );
    };

    let order;
    try {
      const data = {
          customerId,
          idempotencyKey,
          type: dto.type,
          totalAmount,
          deliveryFee,
          amountDueOnDelivery,
          vendorName: dto.vendorName,
          addressLabel,
          paymentMethod,
          notes: dto.notes,
          items: { create: lineItems },
          ...(window
            ? {
                deliveryWindowStart: window.start,
                deliveryWindowEnd: window.end,
                originalWindowStart: window.start,
              }
            : {}),
      } satisfies Prisma.OrderUncheckedCreateInput;
      // With a window limit, the count and the insert happen under a lock on
      // that window, so two customers can't both take its last place.
      order =
        window && windowCapacity > 0
          ? await this.prisma.$transaction(async (tx) => {
              await this.assertRoomInWindow(tx, window.start, windowCapacity);
              return tx.order.create({ data });
            })
          : await this.prisma.order.create({ data });
    } catch (error) {
      await releaseReserved();
      // Two retries with the same key arrived together and the other one
      // created the order. This request's stock was just given back, so
      // return that order.
      if (idempotencyKey && isUniqueViolation(error)) {
        const existing = await this.prisma.order.findUnique({
          where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
          select: { id: true },
        });
        if (existing) return this.findOne(existing.id, customerId);
      }
      throw error;
    }

    let orderWithDelivery;
    try {
      if (
        dto.type === OrderType.FOOD ||
        dto.type === OrderType.MARKETPLACE
      ) {
        await this.createDeliveryRow(order.id, savedAddress);
      }

      orderWithDelivery = await this.prisma.order.findUnique({
        where: { id: order.id },
        include: {
          items: {
            include: {
              product: true,
              menuItem: true,
            },
          },
          payment: true,
          delivery: { select: SAFE_DELIVERY_SELECT },
        },
      });
    } catch (error) {
      // The order row exists. Cancel it (without restocking, the stock is
      // returned just below) so the expiry sweep can't return it twice.
      await this.prisma.order
        .updateMany({
          where: { id: order.id },
          data: { status: OrderStatus.CANCELLED },
        })
        .catch(() => undefined);
      await releaseReserved();
      throw error;
    }

    this.events.emit('order.created', orderWithDelivery);

    return orderWithDelivery ? withDeliveryWindow(orderWithDelivery) : orderWithDelivery;
  }

  // ───────── Window limits and closed days (admin settings) ─────────

  private async windowRules(): Promise<{ rules: DeliveryDayRules; capacity: number }> {
    const s = this.settings ? await this.settings.getAll() : null;
    return {
      rules: {
        closedWeekdays: s?.marketplaceClosedWeekdays ?? [],
        closedDates: s?.marketplaceClosedDates ?? [],
      },
      capacity: s?.marketplaceWindowCapacity ?? 0,
    };
  }

  /** Live marketplace orders booked in each of these windows, by start time. */
  private async windowLoad(starts: Date[]): Promise<Map<number, number>> {
    if (starts.length === 0) return new Map();
    const rows = await this.prisma.order.groupBy({
      by: ['deliveryWindowStart'],
      where: {
        type: OrderType.MARKETPLACE,
        deliveryWindowStart: { in: starts },
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] },
      },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.deliveryWindowStart!.getTime(), r._count._all]));
  }

  /**
   * Locks the window (until the transaction ends) and refuses it when full.
   * `exceptOrderId` leaves out the order being moved.
   */
  private async assertRoomInWindow(
    tx: Prisma.TransactionClient,
    start: Date,
    capacity: number,
    exceptOrderId?: string,
  ) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery-window:${start.toISOString()}`}))`;
    const booked = await tx.order.count({
      where: {
        type: OrderType.MARKETPLACE,
        deliveryWindowStart: start,
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] },
        ...(exceptOrderId ? { id: { not: exceptOrderId } } : {}),
      },
    });
    if (booked >= capacity) {
      throw new ConflictException({
        message: 'That delivery time has just filled up. Pick another one.',
        code: 'WINDOW_FULL',
      });
    }
  }

  /**
   * The windows a customer can book now: open days only, and none that is
   * full. The first CHECKOUT_WINDOW_CHOICES that are left.
   */
  private async bookableWindows(): Promise<DeliveryWindow[]> {
    const { rules, capacity } = await this.windowRules();
    if (capacity <= 0) return openWindowsFrom(this.now(), CHECKOUT_WINDOW_CHOICES, rules);
    // Look further ahead so full windows can be skipped (about two weeks).
    const candidates = openWindowsFrom(this.now(), CHECKOUT_WINDOW_CHOICES * 5, rules);
    const load = await this.windowLoad(candidates.map((w) => w.start));
    return candidates
      .filter((w) => (load.get(w.start.getTime()) ?? 0) < capacity)
      .slice(0, CHECKOUT_WINDOW_CHOICES);
  }

  /** The windows a marketplace customer can choose from right now. */
  async getCheckoutWindows() {
    return { windows: (await this.bookableWindows()).map(presentWindow) };
  }

  // The window the customer chose, if it is one they were offered.
  private async pickWindow(start: string | undefined, latestStart?: Date): Promise<DeliveryWindow> {
    const offered = (await this.bookableWindows()).filter((w) => !latestStart || w.start.getTime() <= latestStart.getTime());
    if (offered.length === 0) {
      throw new ConflictException({
        message: 'There are no delivery times available right now. Please try again later.',
        code: 'NO_WINDOWS_AVAILABLE',
      });
    }
    if (!start) return offered[0];
    const at = new Date(start).getTime();
    const chosen = offered.find((w) => w.start.getTime() === at);
    if (!chosen) {
      throw new BadRequestException({
        message: 'That delivery time is no longer available. Pick another one.',
        code: 'WINDOW_NOT_AVAILABLE',
        windows: offered.map(presentWindow),
      });
    }
    return chosen;
  }

  // How many orders the customer has placed, laundry included (the profile's
  // order count), so the app needn't download every order to show it.
  async countMyOrders(customerId: string) {
    const [orders, laundry] = await Promise.all([
      this.prisma.order.count({ where: { customerId } }),
      this.prisma.laundryOrder.count({ where: { customerId } }),
    ]);
    return { count: orders + laundry };
  }

  // Newest first. `take` and `type` narrow it; without them every order is returned.
  async findMyOrders(customerId: string, opts: { take?: number; type?: OrderType } = {}) {
    const orders = await this.prisma.order.findMany({
      where: { customerId, ...(opts.type ? { type: opts.type } : {}) },
      ...(opts.take ? { take: opts.take } : {}),
      include: {
        items: {
          include: {
            product: true,
            menuItem: true,
          },
        },
        payment: true,
        balancePayment: true,
        delivery: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // The code secrets and location fields never leave the server. (A
    // customer sees their code only when opening one order.)
    const current = await this.withCurrentEstimates(orders);
    return current.map((order) =>
      withDeliveryWindow(
        order.delivery
          ? { ...order, delivery: stripDeliverySecrets(order.delivery) }
          : order,
      ),
    );
  }

  /**
   * The date of a pre-order counts from the day its fee is paid, so until
   * then the customer sees the date for paying today, not the one from the
   * day they ordered.
   */
  private async withCurrentEstimates<
    T extends WindowFields & { isPreOrder: boolean; preOrderDateSetAt: Date | null; status: OrderStatus; payment?: { paidAt: Date | null } | null },
  >(orders: T[]): Promise<T[]> {
    const undated = (o: T) => o.isPreOrder && !o.preOrderDateSetAt && o.status === OrderStatus.PENDING;
    if (!orders.some(undated)) return orders;
    const { rules } = await this.windowRules();
    const now = this.now();
    return orders.map((order) => {
      const saved = undated(order) && order.deliveryWindowStart ? windowStartingAt(order.deliveryWindowStart) : null;
      if (!saved) return order;
      const window = preOrderWindow(order.payment?.paidAt ?? now, saved.slot, rules, now);
      return { ...order, deliveryWindowStart: window.start, deliveryWindowEnd: window.end };
    });
  }

  async findOne(id: string, customerId: string) {
    const found = await this.prisma.order.findFirst({
      where: {
        id,
        customerId,
      },
      include: {
        items: {
          include: {
            product: true,
            menuItem: true,
          },
        },
        payment: true,
        balancePayment: true,
        delivery: true,
      },
    });

    if (!found) {
      throw new NotFoundException('Order not found');
    }

    const [order] = await this.withCurrentEstimates([found]);
    let delivery = order.delivery;

    if (delivery?.deliveryCodeEncrypted) {
      const code = await this.revealDeliveryCode(delivery);

      delivery = {
        ...delivery,
        code,
      } as typeof delivery & { code?: string };
    }

    if (delivery) {
      return withDeliveryWindow({
        ...order,
        delivery: stripDeliverySecrets(delivery),
      });
    }

    return withDeliveryWindow(order);
  }

  // ───────── Delivery windows (marketplace) ─────────

  private async ownWindowedOrder(orderId: string, customerId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customerId },
      select: {
        id: true,
        type: true,
        status: true,
        deliveryWindowStart: true,
        originalWindowStart: true,
        rescheduleCount: true,
        isPreOrder: true,
        preOrderDateSetAt: true,
        delivery: { select: { status: true, claimedByStaffId: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');

    const current = order.deliveryWindowStart ? windowStartingAt(order.deliveryWindowStart) : null;
    const original = order.originalWindowStart ? windowStartingAt(order.originalWindowStart) : null;
    if (!current || !original) {
      throw new BadRequestException({
        message: 'This order has no delivery window',
        code: 'NO_DELIVERY_WINDOW',
      });
    }
    return { order, current, original };
  }

  // Why the delivery can't be moved right now, or null if it can.
  private rescheduleBlocker(
    order: { status: OrderStatus; isPreOrder: boolean; preOrderDateSetAt: Date | null; delivery: { status: DeliveryStatus } | null },
    current: DeliveryWindow,
    now: Date,
  ): { code: string; message: string } | null {
    if (!RESCHEDULABLE_ORDER_STATUSES.includes(order.status)) {
      return { code: 'ORDER_NOT_RESCHEDULABLE', message: `This order is ${order.status.toLowerCase().replace(/_/g, ' ')} and can no longer be rescheduled` };
    }
    // Paying the fee fixes the date, so until then there is nothing to move.
    if (order.isPreOrder && !order.preOrderDateSetAt) {
      return { code: 'FEE_NOT_PAID', message: 'Pay the fee first. That sets your delivery date, and then you can change it.' };
    }
    if (order.delivery && !RESCHEDULABLE_DELIVERY_STATUSES.includes(order.delivery.status)) {
      return { code: 'ALREADY_ON_THE_WAY', message: 'Your order has been picked up and can no longer be rescheduled' };
    }
    if (current.start.getTime() <= now.getTime()) {
      return { code: 'WINDOW_STARTED', message: 'Your delivery window has already started, so it can no longer be changed' };
    }
    return null;
  }

  /**
   * The delivery window and the only windows the customer may pick: the
   * original one and the two after it. Windows that have already started
   * are listed but not available.
   */
  async getDeliveryWindows(orderId: string, customerId: string) {
    const { order, current, original } = await this.ownWindowedOrder(orderId, customerId);
    const now = this.now();
    const blocker = this.rescheduleBlocker(order, current, now);
    const { rules, capacity } = await this.windowRules();
    const options = allowedWindows(original, rules);
    const load = capacity > 0 ? await this.windowLoad(options.map((w) => w.start)) : new Map<number, number>();
    // A window is full for this order if others fill it (its own place counts
    // only where it is booked now).
    const isFull = (w: DeliveryWindow) =>
      capacity > 0 &&
      w.start.getTime() !== current.start.getTime() &&
      (load.get(w.start.getTime()) ?? 0) >= capacity;

    return {
      orderId: order.id,
      current: presentWindow(current),
      original: presentWindow(original),
      rescheduleCount: order.rescheduleCount,
      canReschedule: !blocker,
      reason: blocker?.message ?? null,
      options: options.map((w) => ({
        ...presentWindow(w),
        isCurrent: w.start.getTime() === current.start.getTime(),
        isOriginal: w.start.getTime() === original.start.getTime(),
        full: isFull(w),
        available: !blocker && w.start.getTime() > now.getTime() && !isFull(w),
      })),
    };
  }

  /**
   * Moves the delivery to another window. Only the original window and the
   * two after it are accepted; any other date or time is refused. Allowed
   * until the current window starts and while the order has not been picked
   * up. Picking the current window again is a no-op.
   */
  async rescheduleDelivery(orderId: string, customerId: string, windowStart: string) {
    const { order, current, original } = await this.ownWindowedOrder(orderId, customerId);
    const now = this.now();

    const blocker = this.rescheduleBlocker(order, current, now);
    if (blocker) throw new ConflictException(blocker);

    const wanted = new Date(windowStart);
    const { rules, capacity } = await this.windowRules();
    const allowed = allowedWindows(original, rules);
    const target = allowed.find((w) => w.start.getTime() === wanted.getTime());
    if (!target) {
      throw new BadRequestException({
        message: 'Choose one of the delivery windows offered for this order',
        code: 'WINDOW_NOT_ALLOWED',
        allowed: allowed.map(presentWindow),
      });
    }
    if (target.start.getTime() <= now.getTime()) {
      throw new BadRequestException({
        message: 'That delivery window has already started',
        code: 'WINDOW_IN_THE_PAST',
      });
    }

    if (target.start.getTime() === current.start.getTime()) {
      return this.getDeliveryWindows(orderId, customerId);
    }

    // Only if nobody changed it since we read it (a double tap, two phones),
    // and, with a window limit, only if the new window still has room.
    const move = (db: Prisma.TransactionClient | PrismaService) =>
      db.order.updateMany({
        where: {
          id: order.id,
          customerId,
          deliveryWindowStart: current.start,
          status: { in: RESCHEDULABLE_ORDER_STATUSES },
        },
        data: {
          deliveryWindowStart: target.start,
          deliveryWindowEnd: target.end,
          rescheduledAt: now,
          rescheduleCount: { increment: 1 },
        },
      });
    const moved =
      capacity > 0
        ? await this.prisma.$transaction(async (tx) => {
            await this.assertRoomInWindow(tx, target.start, capacity, order.id);
            return move(tx);
          })
        : await move(this.prisma);
    if (moved.count !== 1) {
      throw new ConflictException({
        message: 'This order just changed. Refresh and try again.',
        code: 'ORDER_CHANGED',
      });
    }

    this.events.emit('order.delivery.rescheduled', {
      orderId: order.id,
      customerId,
      claimedByStaffId: order.delivery?.claimedByStaffId ?? undefined,
      from: presentWindow(current),
      to: presentWindow(target),
    });

    return this.getDeliveryWindows(orderId, customerId);
  }

  /**
   * The customer's delivery code in plain text. A code stored under another
   * encryption key (the key was changed, or the order was created by a
   * server with a different key) can't be read back. Rather than failing the
   * whole order with a 500, the customer gets a fresh code: only they ever
   * see it, and the rider checks whatever the customer reads out against the
   * new hash. A code that was already used is simply left out.
   */
  private async revealDeliveryCode(delivery: {
    id: string;
    deliveryCodeEncrypted: string | null;
    deliveryCodeUsed: boolean;
  }): Promise<string | undefined> {
    if (!delivery.deliveryCodeEncrypted) return undefined;
    try {
      return decryptDeliveryCode(delivery.deliveryCodeEncrypted);
    } catch (error) {
      this.logger.warn(
        `Delivery ${delivery.id}: stored code could not be decrypted (${(error as Error).message})`,
      );
    }
    if (delivery.deliveryCodeUsed) return undefined;

    const code = randomInt(100000, 1000000).toString();
    await this.prisma.delivery.update({
      where: { id: delivery.id },
      data: {
        deliveryCodeHash: await bcrypt.hash(code, 10),
        deliveryCodeEncrypted: encryptDeliveryCode(code),
      },
    });
    return code;
  }

  async updateStatus(id: string, dto: UpdateOrderStatusDto) {
    const existingOrder = await this.prisma.order.findUnique({
      where: { id },
      include: { items: true, payment: true, balancePayment: true },
    });

    if (!existingOrder) {
      throw new NotFoundException('Order not found');
    }

    // Commitment orders: not delivered until the items are paid for.
    if (dto.status === OrderStatus.DELIVERED && existingOrder.status !== OrderStatus.DELIVERED) {
      assertBalancePaid(existingOrder);
    }

    // Only forward moves and cancelling an open order (see order-status-rules.ts).
    const check = checkOrderStatusChange(existingOrder.status, dto.status);
    if (!check.ok) {
      const body = { message: check.message, code: check.code, allowed: check.allowed };
      throw check.code === 'REFUND_ON_PAYMENT' ? new BadRequestException(body) : new ConflictException(body);
    }

    // Cancelling an order that has not left the shop puts its stock back,
    // once (the status flip inside is conditional).
    if (dto.status === OrderStatus.CANCELLED && !check.noop) {
      const flipped = await this.cancelAndRestock(existingOrder, [
        OrderStatus.PENDING,
        OrderStatus.CONFIRMED,
        OrderStatus.PREPARING,
      ]);
      // Out for delivery: no restock, but it can still be cancelled.
      if (!flipped) await this.flipStatus(existingOrder.id, [OrderStatus.OUT_FOR_DELIVERY], OrderStatus.CANCELLED);
      // Fastermall cancelled a commitment order (out of stock, say): not the
      // customer's doing, so the delivery fee, and the items if paid, go back.
      if (Number(existingOrder.amountDueOnDelivery) > 0) {
        await this.refundPaid(id, [existingOrder.payment, existingOrder.balancePayment], 'admin:order-cancelled', 'Cancelled by Fastermall');
      }
    } else if (!check.noop) {
      // Conditional on the status we checked, so two admins (or an admin and
      // the delivery flow) changing it at the same moment can't both win.
      await this.flipStatus(existingOrder.id, [existingOrder.status], dto.status);
    }

    const updated = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            product: true,
            menuItem: true,
          },
        },
        payment: true,
        delivery: true,
      },
    });
    if (!updated) throw new NotFoundException('Order not found');

    // Saving the same status again (a double tap in the console) is not news.
    if (updated.status !== existingOrder.status) {
      this.events.emit('order.status.updated', updated);
    }

    return updated.delivery
      ? { ...updated, delivery: stripDeliverySecrets(updated.delivery) }
      : updated;
  }

  /** Sets the status only while it is still one of `from`; a 409 if it changed meanwhile. */
  private async flipStatus(orderId: string, from: OrderStatus[], to: OrderStatus) {
    const changed = await this.prisma.order.updateMany({
      where: { id: orderId, status: { in: from } },
      data: { status: to },
    });
    if (changed.count === 0) {
      throw new ConflictException({
        message: 'This order was just changed by someone else. Reload it and try again.',
        code: 'ORDER_STATE_CHANGED',
      });
    }
  }

  /**
   * Cancels an order and returns marketplace stock, but only if the order is
   * still in one of `allowedFrom`. The conditional update makes it safe to
   * call twice or from two servers: only the first call restocks.
   */
  private async cancelAndRestock(
    order: {
      id: string;
      type: OrderType;
      // Pre-order orders are made to order, never taken from stock.
      preOrderId?: string | null;
      isPreOrder?: boolean;
      items: { productId: string | null; sizeId?: string | null; sizeLabel?: string | null; quantity: number }[];
    },
    allowedFrom: OrderStatus[],
  ): Promise<boolean> {
    let takenFrom: { deliveryId: string; staffUserId: string } | null = null;

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.order.updateMany({
        where: { id: order.id, status: { in: allowedFrom } },
        data: { status: OrderStatus.CANCELLED },
      });
      if (flipped.count !== 1) return false;

      // A partner already on the way is told (after the commit, below).
      const active = await tx.delivery.findFirst({
        where: { orderId: order.id, partnerId: { not: null }, status: { notIn: ['DELIVERED', 'FAILED'] } },
        select: { id: true, partner: { select: { staffUserId: true } } },
      });
      if (active?.partner) takenFrom = { deliveryId: active.id, staffUserId: active.partner.staffUserId };

      await tx.delivery.updateMany({
        where: { orderId: order.id, status: { not: 'DELIVERED' } },
        data: { status: 'FAILED' },
      });

      if (order.type === OrderType.MARKETPLACE && !order.preOrderId && !order.isPreOrder) {
        for (const item of order.items) {
          if (item.productId && (item.sizeId || item.sizeLabel)) {
            // A size goes back to that size and to the product total. A size
            // an admin has removed since (sizeId cleared) has nowhere to go.
            const back = item.sizeId
              ? await tx.productSize.updateMany({ where: { id: item.sizeId, product: { allowsPreOrder: false } }, data: { stock: { increment: item.quantity } } })
              : { count: 0 };
            if (back.count === 1) {
              await tx.product.updateMany({ where: { id: item.productId, allowsPreOrder: false }, data: { stock: { increment: item.quantity } } });
            }
          } else if (item.productId) {
            // A product that became pre-order since then has no stock.
            await tx.product.updateMany({
              where: { id: item.productId, allowsPreOrder: false },
              data: { stock: { increment: item.quantity } },
            });
          }
        }
      }
      return true;
    });

    if (cancelled && takenFrom) {
      const { deliveryId, staffUserId } = takenFrom;
      this.events.emit('delivery.cancelled', { deliveryId, orderId: order.id, staffUserId });
    }
    return cancelled;
  }

  /**
   * Cancels orders nobody paid for, so they stop holding stock:
   * - no payment attempt and not cash: after ORDER_PAYMENT_TIMEOUT_MINUTES
   * - online payment started but never finished: after
   *   ORDER_STARTED_PAYMENT_TIMEOUT_MINUTES (default 2 hours)
   * Cash orders (chosen before cash was removed) and paid orders are never touched.
   */
  async expireUnpaidOrders(now = new Date()): Promise<number> {
    const idleMinutes = this.config.get<number>('orders.paymentTimeoutMinutes') ?? 30;
    const idleCutoff = new Date(now.getTime() - idleMinutes * 60_000);
    const startedMinutes = this.config.get<number>('orders.startedPaymentTimeoutMinutes') ?? DEFAULT_STARTED_PAYMENT_MINUTES;
    const startedCutoff = new Date(now.getTime() - startedMinutes * 60_000);

    const stale = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        // Pre-order orders lapse on their own clock (below).
        preOrderId: null,
        isPreOrder: false,
        OR: [
          {
            createdAt: { lt: idleCutoff },
            OR: [
              { payment: { is: null } },
              {
                payment: {
                  is: {
                    reference: null,
                    method: { not: 'CASH' },
                    status: { not: 'SUCCESSFUL' },
                  },
                },
              },
            ],
          },
          {
            createdAt: { lt: startedCutoff },
            payment: {
              is: { method: { not: 'CASH' }, status: { not: 'SUCCESSFUL' } },
            },
          },
        ],
      },
      include: { items: true },
      take: 200,
    });

    let cancelled = 0;
    for (const order of stale) {
      if (await this.cancelAndRestock(order, [OrderStatus.PENDING])) cancelled++;
    }
    if (cancelled > 0) {
      this.logger.log(`Expired ${cancelled} unpaid order(s) and returned their stock`);
    }
    return cancelled + (await this.expireUnpaidPreOrders(now));
  }

  /**
   * Pre-orders whose fee was not paid in time (48 hours after ordering or
   * accepting, or by the window's start if sooner, plus a short grace for a
   * payment still going through): the order is cancelled and the quote lapses.
   */
  async expireUnpaidPreOrders(now = new Date()): Promise<number> {
    const graceNow = now.getTime() - PREORDER_PAY_GRACE_MS;
    const stale = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        OR: [{ payment: { is: null } }, { payment: { is: { status: { not: 'SUCCESSFUL' } } } }],
        AND: [
          {
            OR: [
              { createdAt: { lt: new Date(graceNow - PREORDER_PAY_WITHIN_MS) } },
              { deliveryWindowStart: { lt: new Date(graceNow) } },
            ],
          },
          { OR: [{ preOrderId: { not: null } }, { isPreOrder: true }] },
        ],
      },
      include: { items: true, preOrder: { select: { id: true, customerId: true } } },
      take: 200,
    });

    let lapsed = 0;
    for (const order of stale) {
      if (!(await this.cancelAndRestock(order, [OrderStatus.PENDING]))) continue;
      lapsed++;
      if (!order.preOrder) continue;
      const moved = await this.prisma.preOrderRequest.updateMany({
        where: { id: order.preOrder.id, status: 'ACCEPTED' },
        data: { status: 'EXPIRED' },
      });
      if (moved.count === 1) {
        this.events.emit('preorder.status.updated', {
          requestId: order.preOrder.id,
          customerId: order.preOrder.customerId,
          status: 'EXPIRED',
        });
      }
    }
    if (lapsed > 0) this.logger.log(`Lapsed ${lapsed} unpaid pre-order(s)`);
    return lapsed;
  }

  // ───────── Pre-orders (see preorders/preorder-payment.ts) ─────────

  /** What pre-ordering costs now and on delivery, and when it would arrive if paid now. */
  async previewPreOrder(productId: string, quantity: number) {
    const product = await this.preOrderProduct(productId);
    const { fee, dueOnDelivery } = await this.preOrderAmounts(product, quantity);
    const { rules } = await this.windowRules();
    const now = this.now();
    return {
      fee,
      dueOnDelivery,
      payWithinHours: PREORDER_PAY_WITHIN_MS / 3_600_000,
      windows: {
        MORNING: presentWindow(preOrderWindow(now, 'MORNING', rules, now)),
        AFTERNOON: presentWindow(preOrderWindow(now, 'AFTERNOON', rules, now)),
      },
    };
  }

  /**
   * A pre-order product ordered without a quote (decided 16 Dec 2026): the
   * commitment fee now, whatever the marketplace switch says, and the price
   * on delivery. Nothing is taken from stock. The window saved here is an
   * estimate: paying the fee sets the real one (setPreOrderDate). It may go
   * over the window limit, because the date is a promise.
   */
  async createDirectPreOrder(customerId: string, dto: CreateDirectPreOrderDto, idempotencyKey?: string) {
    const first = await this.orderWithKey(customerId, idempotencyKey);
    if (first) return first;

    await this.settings?.assertOrderingOpen();
    await this.assertUnpaidOrderRoom(customerId);

    const product = await this.preOrderProduct(dto.productId);
    const choices = choicesOf(product, dto.optionIds);
    const size = pickSize(product, dto.sizeId);

    const savedAddress = dto.addressId ? await this.addresses.getOwned(customerId, dto.addressId) : null;
    const addressLabel = savedAddress ? formatAddressLabel(savedAddress) : dto.addressLabel?.trim();
    if (!addressLabel) {
      throw new BadRequestException({ message: 'Choose where to deliver it', code: 'ADDRESS_REQUIRED' });
    }

    const { fee, dueOnDelivery } = await this.preOrderAmounts(product, dto.quantity);
    const now = this.now();
    const window = preOrderWindow(now, dto.slot, (await this.windowRules()).rules, now);

    let order: { id: string };
    try {
      order = await this.prisma.order.create({
        data: {
          customerId,
          idempotencyKey,
          type: OrderType.MARKETPLACE,
          isPreOrder: true,
          totalAmount: Math.round(dueOnDelivery * 100 + fee * 100) / 100,
          deliveryFee: fee,
          amountDueOnDelivery: dueOnDelivery,
          vendorName: product.vendor?.name,
          addressLabel,
          notes: dto.notes,
          items: {
            create: [
              {
                productId: product.id,
                ...(size ? { sizeId: size.id, sizeLabel: size.label } : {}),
                quantity: dto.quantity,
                unitPrice: Number(product.price),
                ...choices,
              },
            ],
          },
          deliveryWindowStart: window.start,
          deliveryWindowEnd: window.end,
          originalWindowStart: window.start,
        },
      });
    } catch (error) {
      // Two retries with the same key arrived together: the other one won.
      const other = isUniqueViolation(error) ? await this.orderWithKey(customerId, idempotencyKey) : null;
      if (other) return other;
      throw error;
    }
    return this.announcePreOrder(order.id, savedAddress);
  }

  /** The order an earlier request with this key made, if any. */
  private async orderWithKey(customerId: string, idempotencyKey?: string) {
    if (!idempotencyKey) return null;
    const existing = await this.prisma.order.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
      select: { id: true },
    });
    return existing ? this.findOne(existing.id, customerId) : null;
  }

  private async preOrderProduct(productId: string) {
    const [product] = await this.marketplace.getProductsByIds([productId]);
    if (!product) throw new NotFoundException('Product not found');
    if (!product.allowsPreOrder) {
      throw new BadRequestException({ message: `${product.name} is in stock. Add it to your cart instead.`, code: 'NOT_A_PREORDER' });
    }
    return product;
  }

  private async preOrderAmounts(product: { price: unknown; massClass: MassClass }, quantity: number) {
    const settings = commitmentSettings(this.settings ? await this.settings.getAll() : null);
    return {
      fee: commitmentFee([product.massClass], settings).fee,
      dueOnDelivery: Math.round(Number(product.price) * 100 * quantity) / 100,
    };
  }

  /**
   * The fee of a pre-order is paid: its delivery date is now fixed, 3 days
   * after the day it was paid, at the time of day the customer chose. Only
   * the first caller sets it, so there is one date and one notification.
   */
  @OnEvent('payment.successful')
  async setPreOrderDate(payment: { orderId?: string | null; paidAt?: Date | null }) {
    if (!payment.orderId) return;
    const order = await this.prisma.order.findFirst({
      where: {
        id: payment.orderId,
        isPreOrder: true,
        preOrderDateSetAt: null,
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] },
      },
      select: { id: true, customerId: true, deliveryWindowStart: true },
    });
    if (!order) return;

    const now = this.now();
    const slot = (order.deliveryWindowStart && windowStartingAt(order.deliveryWindowStart)?.slot) || 'MORNING';
    const window = preOrderWindow(payment.paidAt ?? now, slot, (await this.windowRules()).rules, now);
    const set = await this.prisma.order.updateMany({
      where: { id: order.id, preOrderDateSetAt: null },
      data: {
        deliveryWindowStart: window.start,
        deliveryWindowEnd: window.end,
        originalWindowStart: window.start,
        preOrderDateSetAt: now,
      },
    });
    if (set.count !== 1) return;
    const event: PreOrderScheduledEvent = { orderId: order.id, customerId: order.customerId, window: presentWindow(window) };
    this.events.emit('preorder.scheduled', event);
  }

  // Paid pre-orders whose date was never set (the server stopped just then).
  private async dateMissedPreOrders() {
    const missed = await this.prisma.order.findMany({
      where: {
        isPreOrder: true,
        preOrderDateSetAt: null,
        status: { notIn: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] },
        payment: { is: { status: 'SUCCESSFUL' } },
      },
      select: { id: true, payment: { select: { paidAt: true } } },
      take: 200,
    });
    for (const { id, payment } of missed) {
      await this.setPreOrderDate({ orderId: id, paidAt: payment?.paidAt }).catch((e) =>
        this.logger.error(`Could not set the date of pre-order ${id}: ${(e as Error).message}`),
      );
    }
  }

  /** The windows a pre-order can be delivered in: bookable now, starting within 3 days. */
  async getPreOrderWindows() {
    const latest = this.now().getTime() + PREORDER_DELIVERY_WITHIN_MS;
    return {
      windows: (await this.bookableWindows()).filter((w) => w.start.getTime() <= latest).map(presentWindow),
    };
  }

  /**
   * The customer accepts a quote: in one step the request becomes ACCEPTED
   * and its commitment order is made. The order's one line is the quoted
   * price (paid on delivery) and its delivery fee is the commitment fee
   * fixed when quoting (paid now). No stock is taken.
   */
  async createPreOrderOrder(
    customerId: string,
    input: {
      preOrderId: string;
      productId: string | null;
      quotedPrice: number;
      fee: number;
      description: string;
      addressId?: string;
      addressLabel?: string;
      deliveryWindowStart?: string;
      notes?: string;
    },
  ) {
    await this.settings?.assertOrderingOpen();

    const savedAddress = input.addressId ? await this.addresses.getOwned(customerId, input.addressId) : null;
    const addressLabel = savedAddress ? formatAddressLabel(savedAddress) : input.addressLabel?.trim();
    if (!addressLabel) {
      throw new BadRequestException({ message: 'Choose where to deliver it', code: 'ADDRESS_REQUIRED' });
    }

    const window = await this.pickWindow(input.deliveryWindowStart, new Date(this.now().getTime() + PREORDER_DELIVERY_WITHIN_MS));
    const { capacity } = await this.windowRules();

    const price = Math.round(input.quotedPrice * 100) / 100;
    const fee = Math.round(input.fee * 100) / 100;
    const note = [`Pre-order: ${input.description}`.slice(0, 300), input.notes?.trim()].filter(Boolean).join('\n');

    const order = await this.prisma.$transaction(async (tx) => {
      if (capacity > 0) await this.assertRoomInWindow(tx, window.start, capacity);
      // Only from QUOTED, so two taps (or a new quote meanwhile) can't make two orders.
      const accepted = await tx.preOrderRequest.updateMany({
        where: { id: input.preOrderId, customerId, status: 'QUOTED' },
        data: { status: 'ACCEPTED', decidedAt: this.now() },
      });
      if (accepted.count !== 1) {
        throw new ConflictException({ message: 'This quote just changed. Refresh and try again.', code: 'PREORDER_CHANGED' });
      }
      return tx.order.create({
        data: {
          customerId,
          type: OrderType.MARKETPLACE,
          preOrderId: input.preOrderId,
          totalAmount: Math.round(price * 100 + fee * 100) / 100,
          deliveryFee: fee,
          amountDueOnDelivery: price,
          vendorName: 'Fastermall pre-order',
          addressLabel,
          notes: note,
          items: { create: [{ productId: input.productId, quantity: 1, unitPrice: price }] },
          deliveryWindowStart: window.start,
          deliveryWindowEnd: window.end,
          originalWindowStart: window.start,
        },
      });
    });

    return this.announcePreOrder(order.id, savedAddress);
  }

  // Gives a new pre-order its delivery row and announces it, which also makes
  // the payment row for its fee.
  private async announcePreOrder(orderId: string, savedAddress: { lat?: number | null; lng?: number | null } | null) {
    await this.createDeliveryRow(orderId, savedAddress);
    const full = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: { include: { product: true, menuItem: true } }, payment: true, delivery: { select: SAFE_DELIVERY_SELECT } },
    });
    this.events.emit('order.created', full);
    return full ? withDeliveryWindow(full) : full;
  }

  // The delivery record (with its hashed and encrypted code). Not announced
  // yet: riders hear about it once the order is paid
  // (LogisticsService.handlePaymentSuccessful).
  private async createDeliveryRow(orderId: string, savedAddress: { lat?: number | null; lng?: number | null } | null) {
    const deliveryCode = randomInt(100000, 1000000).toString();
    await this.prisma.delivery.create({
      data: {
        orderId,
        status: 'ASSIGNED',
        // Stored for a future map; never returned (see delivery-secrets).
        dropoffLat: savedAddress?.lat ?? undefined,
        dropoffLng: savedAddress?.lng ?? undefined,
        deliveryCodeHash: await bcrypt.hash(deliveryCode, 10),
        deliveryCodeEncrypted: encryptDeliveryCode(deliveryCode),
      },
    });
  }
}
