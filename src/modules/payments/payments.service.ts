import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { randomUUID } from 'crypto';
import { preOrderPayBy } from '../preorders/preorder-payment';
import { PrismaService } from '../../database/prisma.service';
import { InitializePaymentDto } from './dto/initialize-payment.dto';
import { ACCEPTED_PAYMENT_METHODS, CASH_REMOVED_MESSAGE } from './payment-methods';
import {
  PAYMENT_PROVIDER,
  PaymentChannel,
  PaymentProvider,
} from './providers/payment-provider.interface';

type PaymentRow = {
  id: string;
  orderId: string | null;
  laundryOrderId: string | null;
  balanceOrderId?: string | null;
  amount: any;
  method: string;
  status: string;
  reference: string | null;
};

/**
 * What is paid at checkout: the order total, less what a marketplace
 * commitment order leaves to be paid on delivery. Pesewa maths.
 */
export function upfrontAmount(order: { totalAmount: any; amountDueOnDelivery?: any }) {
  return (Math.round(Number(order.totalAmount) * 100) - Math.round(Number(order.amountDueOnDelivery ?? 0) * 100)) / 100;
}

// Methods accepted for the items paid on delivery: Mobile Money or card,
// both through Paystack (decided 3 Dec 2026). No cash.
export const BALANCE_PAYMENT_METHODS = ['MOBILE_MONEY', 'CARD'] as const;

// Order statuses in which the items can no longer be paid for.
const BALANCE_CLOSED = ['CANCELLED', 'REFUNDED', 'DELIVERED'];

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('PaymentsService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    private readonly config: ConfigService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  // A PENDING payment record is created the moment an order or laundry order
  // exists, before the customer has paid. The amount always comes from the
  // order total stored on the server, never from the client.
  // A marketplace commitment order's checkout payment is only its delivery
  // fee; the items are a separate (balance) payment on delivery.
  @OnEvent('order.created')
  async handleOrderCreated(order: { id: string; totalAmount: any; amountDueOnDelivery?: any }) {
    await this.prisma.payment.upsert({
      where: { orderId: order.id },
      create: { orderId: order.id, amount: upfrontAmount(order), method: 'MOBILE_MONEY', status: 'PENDING' },
      update: {},
    });
  }

  @OnEvent('laundry.created')
  async handleLaundryCreated(order: { id: string; totalAmount: any }) {
    await this.prisma.payment.upsert({
      where: { laundryOrderId: order.id },
      create: { laundryOrderId: order.id, amount: order.totalAmount, method: 'MOBILE_MONEY', status: 'PENDING' },
      update: {},
    });
  }

  /**
   * Starts a payment for one of the caller's own orders. CARD and
   * MOBILE_MONEY return a hosted checkout URL from the provider. CASH is no
   * longer accepted (the DTO refuses it too; this check also covers direct
   * calls). A payment still marked CASH from before the change can be paid
   * online here: its method is switched to the one chosen now.
   */
  async initialize(userId: string, dto: InitializePaymentDto) {
    if (!(ACCEPTED_PAYMENT_METHODS as readonly string[]).includes(dto.method)) {
      throw new BadRequestException(CASH_REMOVED_MESSAGE);
    }
    if (!!dto.orderId === !!dto.laundryOrderId) {
      throw new BadRequestException('Provide exactly one of orderId or laundryOrderId');
    }

    const payment =
      dto.purpose === 'BALANCE' ? await this.balancePaymentFor(userId, dto) : await this.findOwnedPayment(userId, dto);

    if (payment.status === 'SUCCESSFUL') {
      throw new ConflictException('This order has already been paid');
    }

    // An order that expired unpaid (or was cancelled) can't be paid any more.
    const order = dto.orderId
      ? await this.prisma.order.findUnique({
          where: { id: dto.orderId },
          select: { status: true, preOrderId: true, isPreOrder: true, createdAt: true, deliveryWindowStart: true },
        })
      : null;
    const cancelled = dto.orderId
      ? order?.status === 'CANCELLED'
      : (await this.prisma.laundryOrder.findUnique({ where: { id: dto.laundryOrderId }, select: { status: true } }))?.status === 'CANCELLED';
    if (cancelled) {
      throw new ConflictException({
        message: 'This order was cancelled, so it can no longer be paid. Please place it again.',
        code: 'ORDER_CANCELLED',
      });
    }
    // A pre-order's fee is due within 48 hours of ordering or accepting (and
    // before its delivery window); after that it lapses (preorder-payment.ts).
    if ((order?.preOrderId || order?.isPreOrder) && dto.purpose !== 'BALANCE' && preOrderPayBy(order).getTime() <= Date.now()) {
      throw new ConflictException({
        message: order.isPreOrder
          ? 'The time to pay this fee has passed. Place the pre-order again if you still want it.'
          : 'The time to pay this pre-order fee has passed, so the quote has lapsed. Send a new request if you still want it.',
        code: 'PREORDER_LAPSED',
      });
    }

    const amount = Number(payment.amount);

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.email) throw new BadRequestException('Your account needs an email address to pay online');

    const currency = this.config.get<string>('payments.currency') ?? 'GHS';
    const channels: PaymentChannel[] = [dto.method === 'CARD' ? 'card' : 'mobile_money'];
    const reference = `FM-${randomUUID()}`;

    const init = await this.provider.initialize({
      reference,
      amount,
      currency,
      email: user.email,
      callbackUrl: this.config.get<string>('payments.callbackUrl'),
      channels,
      metadata: {
        paymentId: payment.id,
        orderId: dto.orderId,
        laundryOrderId: dto.laundryOrderId,
        purpose: dto.purpose ?? 'ORDER',
      },
    });

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: { reference, provider: this.provider.name, method: dto.method, status: 'PENDING' },
    });

    return {
      authorizationUrl: init.authorizationUrl,
      reference,
      amount,
      currency,
      provider: this.provider.name,
    };
  }

  /** Asks the provider for the real outcome of a payment the caller owns. */
  async verify(userId: string, reference: string) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        reference,
        OR: [
          { order: { customerId: userId } },
          { laundryOrder: { customerId: userId } },
          { balanceOrder: { customerId: userId } },
        ],
      },
    });
    if (!payment) throw new NotFoundException('Payment not found');

    return this.settle(payment);
  }

  /**
   * Provider webhook. The signature is checked first; the outcome is then
   * re-confirmed with the provider's API rather than trusting the body.
   */
  async handleWebhook(rawBody: Buffer | string | undefined, signature: string | undefined, body: any) {
    if (!this.provider.verifyWebhookSignature(rawBody, signature)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    const event = this.provider.parseWebhook(body);
    if (!event?.reference || event.type !== 'charge.success') {
      return { received: true };
    }

    const payment = await this.prisma.payment.findUnique({ where: { reference: event.reference } });
    if (!payment) {
      this.logger.warn(`Webhook for unknown reference ${event.reference}`);
      return { received: true };
    }

    try {
      await this.settle(payment);
    } catch (e) {
      // Always answer 200 so the provider doesn't retry a payment we have
      // already judged (e.g. an amount mismatch). The error is logged.
      this.logger.error(`Webhook settle failed for ${event.reference}: ${(e as Error).message}`);
    }
    return { received: true };
  }

  findMyPayments(customerId: string) {
    return this.prisma.payment.findMany({
      where: {
        OR: [{ order: { customerId } }, { laundryOrder: { customerId } }, { balanceOrder: { customerId } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * @deprecated Cash payments were removed (Nov 2026). Kept only so admins
   * can settle CASH payments chosen before the change; no new ones are made.
   *
   * Admin records that cash was handed over for a CASH payment. Only a
   * PENDING cash payment can be marked; the flip is conditional so two
   * admins clicking at once can't both succeed. Emits payment.successful
   * like an online payment (customer notification; delivery if missing).
   */
  async markCashCollected(paymentId: string, staffId: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.method !== 'CASH') {
      throw new BadRequestException('Only cash payments can be marked as collected');
    }
    if (payment.status !== 'PENDING') {
      throw new ConflictException(`This payment is already ${payment.status.toLowerCase()}`);
    }

    const flipped = await this.prisma.payment.updateMany({
      where: { id: payment.id, method: 'CASH', status: 'PENDING' },
      data: { status: 'SUCCESSFUL', paidAt: new Date(), provider: 'cash', providerRef: `collected-by:${staffId}` },
    });
    if (flipped.count !== 1) throw new ConflictException('This payment was just updated by someone else');

    const fresh = await this.prisma.payment.findUnique({ where: { id: payment.id } });
    if (fresh) this.events.emit('payment.successful', fresh);
    return fresh;
  }

  /**
   * Admin refund of a SUCCESSFUL payment. Online payments are refunded
   * through the provider first (nothing is marked if it refuses); cash is
   * marked refunded once the admin has handed the money back. The order's
   * own status is left to the admin. Emits payment.refunded.
   */
  async refund(paymentId: string, staffId: string, reason?: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.status !== 'SUCCESSFUL') {
      throw new ConflictException(`Only successful payments can be refunded (this one is ${payment.status.toLowerCase()})`);
    }

    const online = payment.method !== 'CASH' && payment.provider !== 'cash';
    if (online && !payment.reference) {
      throw new BadRequestException('This payment has no provider reference to refund');
    }

    // Claim the refund first, so two admins (or an admin and a customer
    // cancelling) can't both send it to the provider. If the provider then
    // refuses, the payment goes back to SUCCESSFUL.
    const flipped = await this.prisma.payment.updateMany({
      where: { id: payment.id, status: 'SUCCESSFUL' },
      data: { status: 'REFUNDED' },
    });
    if (flipped.count !== 1) throw new ConflictException('This payment was just updated by someone else');

    let providerRefund: string | null = null;
    if (online) {
      try {
        const result = await this.provider.refund(payment.reference as string, reason);
        providerRefund = result.refundReference ?? result.status;
      } catch (error) {
        await this.prisma.payment
          .updateMany({ where: { id: payment.id, status: 'REFUNDED' }, data: { status: 'SUCCESSFUL' } })
          .catch((e) =>
            this.logger.error(`Payment ${payment.id}: could not undo the refund claim: ${(e as Error).message}`),
          );
        throw error;
      }
    }

    const fresh = await this.prisma.payment.findUnique({ where: { id: payment.id } });
    this.events.emit('payment.refunded', { ...fresh, refundedBy: staffId, reason: reason ?? null, providerRefund });
    return { ...fresh, providerRefund };
  }

  // ── internals ──────────────────────────────────────────────────────

  /**
   * The payment for a marketplace commitment order's items, paid on
   * delivery. Allowed once the delivery fee (commitment) is paid and until
   * the order is delivered or cancelled. Mobile Money or card, via Paystack.
   */
  private async balancePaymentFor(userId: string, dto: InitializePaymentDto): Promise<PaymentRow> {
    if (!dto.orderId) throw new BadRequestException('A balance payment needs an orderId');
    if (!(BALANCE_PAYMENT_METHODS as readonly string[]).includes(dto.method)) {
      throw new BadRequestException({
        message: 'Pay for your items by Mobile Money or card.',
        code: 'BALANCE_METHOD_NOT_ACCEPTED',
      });
    }
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, customerId: userId },
      include: { payment: true, balancePayment: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    const due = Number(order.amountDueOnDelivery);
    if (!(due > 0)) {
      throw new BadRequestException({ message: 'Nothing is due on delivery for this order.', code: 'NO_BALANCE_DUE' });
    }
    if (order.payment?.status !== 'SUCCESSFUL') {
      throw new ConflictException({
        message: 'Pay the delivery fee first to confirm the order.',
        code: 'COMMITMENT_NOT_PAID',
      });
    }
    if (BALANCE_CLOSED.includes(order.status)) {
      throw new ConflictException({
        message: `This order is ${order.status.toLowerCase()}, so it can't be paid for.`,
        code: 'ORDER_CLOSED',
      });
    }
    if (order.balancePayment) return order.balancePayment;
    return this.prisma.payment.upsert({
      where: { balanceOrderId: order.id },
      create: { balanceOrderId: order.id, amount: due, method: 'MOBILE_MONEY', status: 'PENDING' },
      update: {},
    });
  }

  private async findOwnedPayment(userId: string, dto: InitializePaymentDto): Promise<PaymentRow> {
    const existing = await this.prisma.payment.findFirst({
      where: dto.orderId
        ? { orderId: dto.orderId, order: { customerId: userId } }
        : { laundryOrderId: dto.laundryOrderId, laundryOrder: { customerId: userId } },
    });
    if (existing) return existing;

    // The payment row is normally created by the order.created event. If the
    // customer was quick enough to beat it, create it from the stored order.
    if (dto.orderId) {
      const order = await this.prisma.order.findFirst({ where: { id: dto.orderId, customerId: userId } });
      if (!order) throw new NotFoundException('Order not found');
      return this.prisma.payment.upsert({
        where: { orderId: order.id },
        create: { orderId: order.id, amount: upfrontAmount(order), method: 'MOBILE_MONEY', status: 'PENDING' },
        update: {},
      });
    }

    const laundry = await this.prisma.laundryOrder.findFirst({
      where: { id: dto.laundryOrderId, customerId: userId },
    });
    if (!laundry) throw new NotFoundException('Laundry order not found');
    return this.prisma.payment.upsert({
      where: { laundryOrderId: laundry.id },
      create: { laundryOrderId: laundry.id, amount: laundry.totalAmount, method: 'MOBILE_MONEY', status: 'PENDING' },
      update: {},
    });
  }

  private async settle(payment: PaymentRow) {
    if (payment.status === 'SUCCESSFUL' || !payment.reference) return payment;

    const result = await this.provider.verify(payment.reference);

    if (result.status === 'pending') return payment;

    if (result.status === 'failed') {
      await this.prisma.payment.updateMany({
        where: { id: payment.id, status: 'PENDING' },
        data: { status: 'FAILED' },
      });
      return { ...payment, status: 'FAILED' };
    }

    const expectedCurrency = this.config.get<string>('payments.currency') ?? 'GHS';
    const amountOk = Math.abs(result.amount - Number(payment.amount)) < 0.005;
    if (!amountOk || result.currency !== expectedCurrency) {
      this.logger.error(
        `Payment ${payment.id} amount/currency mismatch: paid ${result.amount} ${result.currency}, expected ${Number(payment.amount)} ${expectedCurrency}`,
      );
      throw new BadRequestException('The amount paid does not match the order total. Please contact support.');
    }

    // Only the first caller to flip PENDING/FAILED -> SUCCESSFUL emits the
    // event, so a webhook and a manual verify can't double-trigger delivery.
    const flipped = await this.prisma.payment.updateMany({
      where: { id: payment.id, status: { not: 'SUCCESSFUL' } },
      data: { status: 'SUCCESSFUL', paidAt: result.paidAt ?? new Date(), providerRef: result.providerReference ?? payment.reference },
    });

    const fresh = await this.prisma.payment.findUnique({ where: { id: payment.id } });
    if (flipped.count === 1 && fresh) {
      this.events.emit('payment.successful', fresh);
    }
    return fresh ?? payment;
  }
}
