import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';

/**
 * A delivery is offered to riders (and admins) only once its order is paid.
 * Before this, a food job was announced the moment the order was placed, so a
 * rider could accept it and pay the restaurant for an order that was then
 * never paid and expired.
 *
 * Ready means:
 * - laundry deliveries (no orderId): always, they are only created after payment;
 * - orders whose payment is SUCCESSFUL;
 * - legacy cash orders (chosen before Nov 2026, still PENDING): cash is taken
 *   at the door, so they were never waiting on an online payment.
 */
export const DISPATCH_READY: Prisma.DeliveryWhereInput = {
  OR: [
    { orderId: null },
    {
      order: {
        payment: {
          is: {
            OR: [
              { status: PaymentStatus.SUCCESSFUL },
              { method: PaymentMethod.CASH, status: PaymentStatus.PENDING },
            ],
          },
        },
      },
    },
  ],
};

/** The same rule for a delivery already loaded with its order's payment. */
export function isDispatchReady(delivery: {
  orderId: string | null;
  order?: { payment?: { status: PaymentStatus | string; method: PaymentMethod | string } | null } | null;
}): boolean {
  if (!delivery.orderId) return true;
  const payment = delivery.order?.payment;
  if (!payment) return false;
  return (
    payment.status === PaymentStatus.SUCCESSFUL ||
    (payment.method === PaymentMethod.CASH && payment.status === PaymentStatus.PENDING)
  );
}

export const NOT_PAID_YET = {
  message: 'This order has not been paid yet, so it cannot be delivered.',
  code: 'ORDER_NOT_PAID',
} as const;
