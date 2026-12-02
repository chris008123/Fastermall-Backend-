import { windowLabel } from './delivery-windows';

/**
 * Laundry collection and return times (agreed 2 Dec 2026).
 *
 * Clothes are only collected (or accepted at the counter) and returned in the
 * evening, 17:00 – 20:00 Ghana time (UTC, no daylight saving).
 *
 *   order placed before the cut-off   -> collected this evening
 *   order placed at/after the cut-off -> collected tomorrow evening
 *   returned                          -> the evening after collection
 *
 * The cut-off is an admin setting (laundryPickupCutoffHour, default 17:00),
 * so an order placed at 2 PM is collected at 5–8 PM today and comes back at
 * 5–8 PM tomorrow.
 */
export const LAUNDRY_WINDOW_START_HOUR = 17;
export const LAUNDRY_WINDOW_END_HOUR = 20;
export const DEFAULT_LAUNDRY_PICKUP_CUTOFF_HOUR = 17;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface LaundryWindow {
  start: Date;
  end: Date;
}

function midnight(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/** The 17:00–20:00 window on the (Ghana) day of `day`. */
export function eveningOf(day: Date): LaundryWindow {
  const m = midnight(day).getTime();
  return {
    start: new Date(m + LAUNDRY_WINDOW_START_HOUR * HOUR_MS),
    end: new Date(m + LAUNDRY_WINDOW_END_HOUR * HOUR_MS),
  };
}

/** When an order placed at `placedAt` is collected. */
export function laundryPickupWindow(
  placedAt: Date,
  cutoffHour = DEFAULT_LAUNDRY_PICKUP_CUTOFF_HOUR,
): LaundryWindow {
  const minutes = placedAt.getUTCHours() * 60 + placedAt.getUTCMinutes();
  return minutes < cutoffHour * 60 ? eveningOf(placedAt) : eveningOf(new Date(placedAt.getTime() + DAY_MS));
}

/** When clothes collected in `pickup` come back: the next evening. */
export function laundryReturnWindow(pickup: LaundryWindow): LaundryWindow {
  return eveningOf(new Date(pickup.start.getTime() + DAY_MS));
}

/** The window that starts at a stored time (the end is always 20:00). */
export function laundryWindowStartingAt(start: Date | null | undefined): LaundryWindow | null {
  if (!start || Number.isNaN(start.getTime())) return null;
  const evening = eveningOf(start);
  return evening.start.getTime() === start.getTime() ? evening : null;
}

/** The JSON shape the apps get, e.g. label "Tue 2 Dec, 5:00 PM – 8:00 PM". */
export function presentLaundryWindow(window: LaundryWindow | null) {
  if (!window) return null;
  return {
    start: window.start.toISOString(),
    end: window.end.toISOString(),
    label: windowLabel(window),
  };
}

/**
 * Adds `pickupWindow` and `returnWindow` to a laundry order from its stored
 * pickupAt / deliverAt. Orders placed before the evening rule (any other
 * time) get null, so the app falls back to the raw times.
 */
export function withLaundryWindows<T extends { pickupAt?: Date | null; deliverAt?: Date | null }>(order: T) {
  return {
    ...order,
    pickupWindow: presentLaundryWindow(laundryWindowStartingAt(order.pickupAt)),
    returnWindow: presentLaundryWindow(laundryWindowStartingAt(order.deliverAt)),
  };
}
