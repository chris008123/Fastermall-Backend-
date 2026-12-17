import { DeliveryDayRules, DeliveryWindow, isDeliveryDay, makeWindow, WindowSlot } from '../../shared/utils/delivery-windows';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A pre-order arrives this many days after the day its fee is paid. */
export const PREORDER_DAYS = 3;
// Two months ahead covers any sensible run of closed days.
const SEARCH_DAYS = 60;

/**
 * When a pre-order paid at `paidAt` is delivered (decided 16 Dec 2026): 3
 * calendar days later, Ghana time, whatever the hour it was paid. A closed
 * day moves it to the next open one at the same time of day. So does a
 * payment confirmed so late that the time has already passed.
 */
export function preOrderWindow(paidAt: Date, slot: WindowSlot, rules: DeliveryDayRules, now: Date): DeliveryWindow {
  const due = makeWindow(new Date(paidAt.getTime() + PREORDER_DAYS * DAY_MS), slot);
  for (let i = 0; i < SEARCH_DAYS; i++) {
    const window = makeWindow(new Date(due.start.getTime() + i * DAY_MS), slot);
    if (window.start.getTime() > now.getTime() && isDeliveryDay(window.start, rules)) return window;
  }
  return due;
}
