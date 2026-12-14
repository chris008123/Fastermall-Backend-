import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { MassClass, OrderStatus, PreOrderStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../../shared/storage/storage.service';
import { IMAGE_TYPES, sniffImageType, UploadedImage } from '../marketplace/product-images.service';
import { JOBS_RUN_EVENT } from '../jobs/jobs.service';
import { feeForClass } from '../orders/commitment';
import { OrdersService, withDeliveryWindow } from '../orders/orders.service';
import { SettingsService } from '../settings/settings.service';
import { preOrderPayBy } from './preorder-payment';
import {
  AcceptPreOrderDto,
  AdminPreOrderStatusDto,
  CreatePreOrderDto,
  CreateVariantDto,
  QuotePreOrderDto,
  UpdateVariantDto,
} from './dto/preorder.dto';

const MAX_SPEC_ENTRIES = 20;
const MAX_SPEC_TEXT = 200;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Who may move a request from which statuses. An ACCEPTED one is cancelled
// through its order (the fee is kept once paid).
const CUSTOMER_CANCELLABLE: PreOrderStatus[] = ['SUBMITTED', 'QUOTED', 'ACCEPTED'];
const ADMIN_QUOTABLE: PreOrderStatus[] = ['SUBMITTED', 'QUOTED'];
const ADMIN_CANCELLABLE: PreOrderStatus[] = ['SUBMITTED', 'QUOTED', 'ACCEPTED'];

const REQUEST_INCLUDE = {
  product: { select: { id: true, name: true, price: true, imageUrl: true } },
  variant: { select: { id: true, name: true, priceDelta: true, imageUrl: true } },
  images: { orderBy: { createdAt: 'asc' }, select: { id: true, path: true, contentType: true, createdAt: true } },
  order: {
    select: {
      id: true,
      status: true,
      createdAt: true,
      deliveryFee: true,
      amountDueOnDelivery: true,
      deliveryWindowStart: true,
      deliveryWindowEnd: true,
      rescheduleCount: true,
      feeForfeited: true,
      payment: { select: { status: true } },
      balancePayment: { select: { status: true } },
    },
  },
} satisfies Prisma.PreOrderRequestInclude;

type RequestRow = Prisma.PreOrderRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

/**
 * Pre-orders (requirement 2.12B). A customer asks for something made to
 * order; an admin quotes a price and a weight class; the customer accepts,
 * which makes a commitment order (fee now, the price on delivery, see
 * preorder-payment.ts), or declines. The request then follows its order:
 * delivered → FULFILLED, cancelled → CANCELLED, fee unpaid in time → EXPIRED.
 */
@Injectable()
export class PreOrdersService {
  private readonly logger = new Logger(PreOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly orders: OrdersService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  protected now() {
    return new Date();
  }

  private get bucket() {
    return this.config.get<string>('preOrders.bucket') ?? 'preorder-references';
  }
  private get maxImages() {
    return this.config.get<number>('preOrders.maxImages') ?? 5;
  }

  // ───────── Customer ─────────

  async create(customerId: string, dto: CreatePreOrderDto) {
    const specifications = this.cleanSpecifications(dto.specifications);

    if (dto.variantId && !dto.productId) {
      throw new BadRequestException({ message: 'A design needs its product', code: 'INVALID_PREORDER' });
    }
    if (dto.productId) {
      const product = await this.prisma.product.findUnique({
        where: { id: dto.productId },
        select: { id: true, allowsPreOrder: true },
      });
      if (!product) throw new NotFoundException('Product not found');
      if (!product.allowsPreOrder) {
        throw new BadRequestException({ message: 'This product cannot be pre-ordered', code: 'PREORDER_NOT_ALLOWED' });
      }
      if (dto.variantId) {
        const variant = await this.prisma.productVariant.findFirst({
          where: { id: dto.variantId, productId: dto.productId, isActive: true },
          select: { id: true },
        });
        if (!variant) throw new BadRequestException({ message: 'That design is not available for this product', code: 'INVALID_VARIANT' });
      }
    }

    const created = await this.prisma.preOrderRequest.create({
      data: {
        customerId,
        productId: dto.productId ?? null,
        variantId: dto.variantId ?? null,
        description: dto.description,
        specifications: specifications ?? Prisma.JsonNull,
        quantity: dto.quantity ?? 1,
      },
      include: REQUEST_INCLUDE,
    });
    this.events?.emit('preorder.submitted', { requestId: created.id, customerId });
    return this.present(created);
  }

  async listMine(customerId: string) {
    await this.syncWithOrders();
    const rows = await this.prisma.preOrderRequest.findMany({
      where: { customerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      include: REQUEST_INCLUDE,
    });
    return Promise.all(rows.map((r) => this.present(r)));
  }

  async findMine(customerId: string, id: string) {
    await this.syncWithOrders(id);
    const row = await this.prisma.preOrderRequest.findFirst({ where: { id, customerId }, include: REQUEST_INCLUDE });
    if (!row) throw new NotFoundException('Pre-order not found');
    return this.present(row);
  }

  /** Reference photos, while the request is still waiting for a quote. */
  async addImages(customerId: string, id: string, files: UploadedImage[]) {
    const row = await this.prisma.preOrderRequest.findFirst({
      where: { id, customerId },
      select: { id: true, status: true, _count: { select: { images: true } } },
    });
    if (!row) throw new NotFoundException('Pre-order not found');
    if (row.status !== 'SUBMITTED') {
      throw new ConflictException({ message: 'Photos can only be added before the quote', code: 'PREORDER_LOCKED' });
    }
    if (!files?.length) throw new BadRequestException({ message: 'Attach at least one image in the "images" field', code: 'NO_IMAGE' });
    if (row._count.images + files.length > this.maxImages) {
      throw new ConflictException({ message: `At most ${this.maxImages} photos per request`, code: 'TOO_MANY_IMAGES' });
    }

    const checked = files.map((file) => {
      if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
        throw new PayloadTooLargeException({ message: 'Each photo must be 5 MB or less', code: 'IMAGE_TOO_LARGE' });
      }
      const type = sniffImageType(file.buffer);
      if (!type) throw new BadRequestException({ message: 'Photos must be JPEG, PNG or WebP', code: 'UNSUPPORTED_IMAGE_TYPE' });
      return { file, type };
    });

    const uploaded: { path: string; type: string; size: number }[] = [];
    try {
      for (const { file, type } of checked) {
        const path = `preorders/${id}/${randomUUID()}.${IMAGE_TYPES[type]}`;
        await this.storage.uploadPrivate(this.bucket, path, file.buffer, type);
        uploaded.push({ path, type, size: file.buffer.length });
      }
      await this.prisma.preOrderImage.createMany({
        data: uploaded.map((u) => ({ requestId: id, path: u.path, contentType: u.type, sizeBytes: u.size })),
      });
    } catch (error) {
      await this.storage.removeFromBucket(this.bucket, uploaded.map((u) => u.path));
      throw error;
    }
    return this.findMine(customerId, id);
  }

  /** The delivery windows the customer can pick when accepting this quote. */
  async deliveryWindows(customerId: string, id: string) {
    const row = await this.prisma.preOrderRequest.findFirst({ where: { id, customerId }, select: { status: true } });
    if (!row) throw new NotFoundException('Pre-order not found');
    if (row.status !== 'QUOTED') {
      throw new ConflictException({ message: 'This quote can no longer be accepted', code: 'INVALID_PREORDER_STATUS' });
    }
    return this.orders.getPreOrderWindows();
  }

  /**
   * Accepts the quote: makes the commitment order (fee now, the quoted price
   * on delivery) in the window the customer picked. Pay the fee next with
   * POST /payments/initialize { orderId: order.id }.
   */
  async accept(customerId: string, id: string, dto: AcceptPreOrderDto = {}) {
    const row = await this.prisma.preOrderRequest.findFirst({
      where: { id, customerId },
      select: { status: true, quotedPrice: true, commitmentFee: true, massClass: true, productId: true, description: true },
    });
    if (!row) throw new NotFoundException('Pre-order not found');
    if (row.status !== 'QUOTED' || row.quotedPrice === null) {
      throw new ConflictException({
        message: `This pre-order is ${row.status.toLowerCase()} and cannot be marked accepted`,
        code: 'INVALID_PREORDER_STATUS',
      });
    }
    // Quotes sent before fees existed: the class picked then, or NORMAL.
    const fee = row.commitmentFee !== null ? Number(row.commitmentFee) : await this.feeFor(row.massClass ?? MassClass.NORMAL);

    await this.orders.createPreOrderOrder(customerId, {
      preOrderId: id,
      productId: row.productId,
      quotedPrice: Number(row.quotedPrice),
      fee,
      description: row.description,
      addressId: dto.addressId,
      addressLabel: dto.addressLabel,
      deliveryWindowStart: dto.deliveryWindowStart,
      notes: dto.notes,
    });
    this.events?.emit('preorder.customer.decided', { requestId: id, customerId, status: 'ACCEPTED' });
    return this.findMine(customerId, id);
  }

  decline(customerId: string, id: string, note?: string) {
    return this.customerDecision(customerId, id, ['QUOTED'], 'DECLINED', note);
  }

  /**
   * Before accepting: the request is simply cancelled. After: its order is
   * cancelled like any commitment order (while it is still PENDING or
   * CONFIRMED); a paid fee is kept and anything else paid is refunded.
   */
  async cancel(customerId: string, id: string, note?: string) {
    const row = await this.prisma.preOrderRequest.findFirst({
      where: { id, customerId },
      select: { status: true, order: { select: { id: true, status: true } } },
    });
    if (row?.status === 'ACCEPTED' && row.order && row.order.status !== OrderStatus.CANCELLED) {
      const result = await this.orders.cancelByCustomer(row.order.id, customerId);
      await this.prisma.preOrderRequest.updateMany({
        where: { id, status: 'ACCEPTED' },
        data: { status: 'CANCELLED', decidedAt: this.now(), ...(note !== undefined ? { customerNote: note || null } : {}) },
      });
      this.events?.emit('preorder.customer.decided', { requestId: id, customerId, status: 'CANCELLED' });
      return { ...(await this.findMine(customerId, id)), refund: result.refund, deliveryFeeKept: result.deliveryFeeKept ?? '0' };
    }
    return this.customerDecision(customerId, id, ['SUBMITTED', 'QUOTED'], 'CANCELLED', note);
  }

  private async customerDecision(
    customerId: string,
    id: string,
    from: PreOrderStatus[],
    to: PreOrderStatus,
    note?: string,
  ) {
    const row = await this.prisma.preOrderRequest.findFirst({ where: { id, customerId }, select: { status: true } });
    if (!row) throw new NotFoundException('Pre-order not found');
    await this.transition(id, from, to, {
      decidedAt: this.now(),
      ...(note !== undefined ? { customerNote: note || null } : {}),
    }, row.status);
    this.events?.emit('preorder.customer.decided', { requestId: id, customerId, status: to });
    return this.findMine(customerId, id);
  }

  // ───────── Admin ─────────

  async adminList(status?: string) {
    await this.syncWithOrders();
    const rows = await this.prisma.preOrderRequest.findMany({
      where: status ? { status: status as PreOrderStatus } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
      include: { ...REQUEST_INCLUDE, customer: { select: { id: true, fullName: true, phone: true, email: true } } },
    });
    return Promise.all(rows.map((r) => this.present(r)));
  }

  async adminFind(id: string) {
    await this.syncWithOrders(id);
    const row = await this.prisma.preOrderRequest.findUnique({
      where: { id },
      include: { ...REQUEST_INCLUDE, customer: { select: { id: true, fullName: true, phone: true, email: true } } },
    });
    if (!row) throw new NotFoundException('Pre-order not found');
    return this.present(row);
  }

  /**
   * Price and weight class for the request; the class fixes the commitment
   * fee the customer pays when accepting. A new quote replaces the old one.
   */
  async quote(id: string, dto: QuotePreOrderDto) {
    const row = await this.prisma.preOrderRequest.findUnique({ where: { id }, select: { status: true, customerId: true } });
    if (!row) throw new NotFoundException('Pre-order not found');
    const estimatedDate = dto.estimatedDate ? new Date(dto.estimatedDate) : null;
    if (estimatedDate && estimatedDate.getTime() <= this.now().getTime()) {
      throw new BadRequestException({ message: 'The estimated date must be in the future', code: 'INVALID_DATE' });
    }
    const massClass = dto.massClass ?? MassClass.NORMAL;
    const fee = await this.feeFor(massClass);
    await this.transition(id, ADMIN_QUOTABLE, 'QUOTED', {
      quotedPrice: new Prisma.Decimal(dto.price),
      massClass,
      commitmentFee: new Prisma.Decimal(fee),
      estimatedDate,
      quotedAt: this.now(),
      adminNote: dto.note || null,
    }, row.status);
    this.events?.emit('preorder.quoted', { requestId: id, customerId: row.customerId, price: dto.price, fee, estimatedDate: dto.estimatedDate });
    return this.adminFind(id);
  }

  /**
   * CANCELLED before it is fulfilled; with an order, the order is cancelled
   * by Fastermall, so the fee and anything paid are refunded. FULFILLED only
   * for requests accepted before payment existed (no order): otherwise the
   * request is fulfilled when its order is delivered.
   */
  async adminSetStatus(id: string, dto: AdminPreOrderStatusDto) {
    const row = await this.prisma.preOrderRequest.findUnique({
      where: { id },
      select: { status: true, customerId: true, order: { select: { id: true, status: true } } },
    });
    if (!row) throw new NotFoundException('Pre-order not found');
    if (dto.status === 'FULFILLED' && row.order) {
      throw new ConflictException({
        message: 'This pre-order is completed when its order is delivered. Update the order instead.',
        code: 'PREORDER_FOLLOWS_ORDER',
      });
    }
    if (dto.status === 'CANCELLED' && row.status === 'ACCEPTED' && row.order) {
      const open: OrderStatus[] = [OrderStatus.PENDING, OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.OUT_FOR_DELIVERY];
      if (open.includes(row.order.status)) await this.orders.updateStatus(row.order.id, { status: OrderStatus.CANCELLED });
    }
    const from: PreOrderStatus[] = dto.status === 'FULFILLED' ? ['ACCEPTED'] : ADMIN_CANCELLABLE;
    await this.transition(id, from, dto.status, { adminNote: dto.note ?? undefined }, row.status);
    this.events?.emit('preorder.status.updated', { requestId: id, customerId: row.customerId, status: dto.status, note: dto.note });
    return this.adminFind(id);
  }

  // Variants (designs) on a product.

  async listVariants(productId: string) {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found');
    return this.prisma.productVariant.findMany({
      where: { productId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async createVariant(productId: string, dto: CreateVariantDto) {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found');
    this.assertHttps(dto.imageUrl);
    return this.prisma.productVariant.create({
      data: {
        productId,
        name: dto.name,
        description: dto.description || null,
        priceDelta: dto.priceDelta ?? 0,
        imageUrl: dto.imageUrl || null,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  async updateVariant(id: string, dto: UpdateVariantDto) {
    if (Object.keys(dto).length === 0) throw new BadRequestException('Nothing to update');
    this.assertHttps(dto.imageUrl);
    try {
      return await this.prisma.productVariant.update({
        where: { id },
        data: { ...dto, ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl || null } : {}) },
      });
    } catch (e) {
      throw this.notFound(e, 'Design not found');
    }
  }

  /** Requests that named this design keep their text; the link is cleared. */
  async deleteVariant(id: string) {
    try {
      await this.prisma.productVariant.delete({ where: { id } });
    } catch (e) {
      throw this.notFound(e, 'Design not found');
    }
    return { deleted: true };
  }

  // ───────── Internals ─────────

  /** The commitment fee for a weight class (marketplace table less the seasonal discount). */
  private async feeFor(massClass: MassClass) {
    const s = this.settings ? await this.settings.getAll() : null;
    return feeForClass(massClass, {
      commitmentFeeNormal: s?.commitmentFeeNormal ?? 15,
      commitmentFeeMedium: s?.commitmentFeeMedium ?? 30,
      commitmentFeeHeavy: s?.commitmentFeeHeavy ?? 50,
      commitmentDiscountPercent: s?.commitmentDiscountPercent ?? 0,
    });
  }

  /**
   * Accepted requests follow their order: delivered → FULFILLED, cancelled
   * or refunded → CANCELLED. Run before reads and by the clean-up jobs, as
   * orders are delivered and cancelled in several places.
   */
  @OnEvent(JOBS_RUN_EVENT)
  async syncWithOrders(id?: string) {
    const scope = typeof id === 'string' ? { id } : {};
    await this.prisma.preOrderRequest.updateMany({
      where: { ...scope, status: 'ACCEPTED', order: { is: { status: OrderStatus.DELIVERED } } },
      data: { status: 'FULFILLED' },
    });
    await this.prisma.preOrderRequest.updateMany({
      where: { ...scope, status: 'ACCEPTED', order: { is: { status: { in: [OrderStatus.CANCELLED, OrderStatus.REFUNDED] } } } },
      data: { status: 'CANCELLED' },
    });
  }

  // Moves the status only if it is still one of `from` (two clicks, or the
  // customer and an admin at the same time, can't both win).
  private async transition(
    id: string,
    from: PreOrderStatus[],
    to: PreOrderStatus,
    data: Prisma.PreOrderRequestUpdateManyMutationInput,
    current: PreOrderStatus,
  ) {
    if (!from.includes(current)) {
      throw new ConflictException({
        message: `This pre-order is ${current.toLowerCase()} and cannot be marked ${to.toLowerCase()}`,
        code: 'INVALID_PREORDER_STATUS',
      });
    }
    const moved = await this.prisma.preOrderRequest.updateMany({
      where: { id, status: { in: from } },
      data: { ...data, status: to },
    });
    if (moved.count !== 1) {
      throw new ConflictException({ message: 'This pre-order just changed. Refresh and try again.', code: 'PREORDER_CHANGED' });
    }
  }

  private cleanSpecifications(specs?: Record<string, unknown>) {
    if (specs === undefined || specs === null) return null;
    const entries = Object.entries(specs);
    if (entries.length > MAX_SPEC_ENTRIES) {
      throw new BadRequestException({ message: `At most ${MAX_SPEC_ENTRIES} specifications`, code: 'INVALID_SPECIFICATIONS' });
    }
    const out: Record<string, string> = {};
    for (const [key, value] of entries) {
      const k = key.trim();
      if (!k || k.length > 60 || (typeof value !== 'string' && typeof value !== 'number') || String(value).trim().length > MAX_SPEC_TEXT) {
        throw new BadRequestException({
          message: 'Each specification needs a short label and a text value',
          code: 'INVALID_SPECIFICATIONS',
        });
      }
      out[k] = String(value).trim();
    }
    return entries.length ? out : null;
  }

  private assertHttps(url?: string | null) {
    if (url && !/^https:\/\/\S+$/i.test(url)) {
      throw new BadRequestException({ message: 'imageUrl must be an https link', code: 'INVALID_IMAGE_URL' });
    }
  }

  private notFound(e: unknown, message: string) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') return new NotFoundException(message);
    return e;
  }

  // Swaps stored paths for short-lived links; a storage hiccup never hides the request.
  private async present<T extends RequestRow>(row: T) {
    let urls: (string | null)[] = row.images.map(() => null);
    if (row.images.length) {
      try {
        urls = await this.storage.signedUrls(this.bucket, row.images.map((i) => i.path), 600);
      } catch (error) {
        this.logger.warn(`Could not sign pre-order photos for ${row.id}: ${(error as Error).message}`);
      }
    }
    const { order, ...rest } = row;
    return {
      ...rest,
      images: row.images.map((img, i) => ({ id: img.id, contentType: img.contentType, createdAt: img.createdAt, url: urls[i] })),
      // The commitment order made on accepting, and when its fee must be paid by.
      order: order
        ? {
            ...withDeliveryWindow(order),
            paymentStatus: order.payment?.status ?? 'PENDING',
            balancePaymentStatus: order.balancePayment?.status ?? null,
            payBy: preOrderPayBy(order).toISOString(),
            payment: undefined,
            balancePayment: undefined,
          }
        : null,
    };
  }
}
