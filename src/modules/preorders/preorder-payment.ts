/**
 * Paying for a pre-order (decided 12 Dec 2026, QUESTIONS_FOR_GIDEON.md 6-10).
 *
 * Accepting a quote makes a marketplace commitment order: the customer pays
 * the commitment fee now (the weight class the admin picked when quoting,
 * from the marketplace fee table less the seasonal discount, whatever the
 * marketplace commitment switch says) and the quoted price on delivery.
 *
 * - The fee must be paid within 48 hours of accepting, and before the chosen
 *   delivery window starts; otherwise the quote lapses (EXPIRED).
 * - Delivery is within 3 days: the customer picks a window starting no later
 *   than 3 days after accepting, so it is within 3 days of paying too.
 * - The customer cancels: the fee is kept. Fastermall cancels: everything is
 *   refunded. Both are the ordinary commitment-order rules.
 */
export const PREORDER_PAY_WITHIN_MS = 48 * 60 * 60 * 1000;
export const PREORDER_DELIVERY_WITHIN_MS = 3 * 24 * 60 * 60 * 1000;
// A payment started just before the deadline gets this long to finish before
// the sweep cancels the order (so money isn't taken for a cancelled order).
export const PREORDER_PAY_GRACE_MS = 30 * 60 * 1000;

/** When the fee must be paid by: 48 hours after accepting, or the window's start if sooner. */
export function preOrderPayBy(order: { createdAt: Date; deliveryWindowStart?: Date | null }): Date {
  const byTime = order.createdAt.getTime() + PREORDER_PAY_WITHIN_MS;
  const byWindow = order.deliveryWindowStart?.getTime() ?? Infinity;
  return new Date(Math.min(byTime, byWindow));
}
