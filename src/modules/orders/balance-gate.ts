import { ConflictException } from '@nestjs/common';

/**
 * A marketplace commitment order can't be marked delivered until the
 * customer has paid for the items (the balance due on delivery).
 */
export function assertBalancePaid(order: {
  amountDueOnDelivery?: unknown;
  balancePayment?: { status: string } | null;
}) {
  if (Number(order.amountDueOnDelivery ?? 0) <= 0) return;
  if (order.balancePayment?.status === 'SUCCESSFUL') return;
  throw new ConflictException({
    message: 'The customer has not paid for the items yet. Ask them to pay by Mobile Money in the app before handing over.',
    code: 'BALANCE_NOT_PAID',
  });
}
