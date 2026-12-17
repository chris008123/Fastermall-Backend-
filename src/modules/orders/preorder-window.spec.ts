import { ALL_DAYS_OPEN, DeliveryDayRules, WindowSlot } from '../../shared/utils/delivery-windows';
import { preOrderWindow } from './preorder-window';

// A pre-order arrives 3 days after its fee is paid (decided 16 Dec 2026).
// Ghana time = UTC. 21 Dec 2026 is a Monday.
const closed = (closedDates: string[], closedWeekdays: number[] = []): DeliveryDayRules => ({ closedDates, closedWeekdays });

describe('preOrderWindow', () => {
  it.each<[string, string, WindowSlot, DeliveryDayRules, string | null, string]>([
    ['paid first thing on Monday: Thursday', '2026-12-21T00:00:00Z', 'MORNING', ALL_DAYS_OPEN, null, '2026-12-24T10:00:00.000Z'],
    ['paid last thing on Monday: still Thursday', '2026-12-21T23:59:59Z', 'AFTERNOON', ALL_DAYS_OPEN, null, '2026-12-24T16:00:00.000Z'],
    ['a closed day moves to the next open one', '2026-12-22T08:00:00Z', 'MORNING', closed(['2026-12-25']), null, '2026-12-26T10:00:00.000Z'],
    ['two closed days in a row', '2026-12-22T08:00:00Z', 'AFTERNOON', closed(['2026-12-25'], [6]), null, '2026-12-27T16:00:00.000Z'],
    ['confirmed after that time has passed: the next day', '2026-12-21T09:00:00Z', 'MORNING', ALL_DAYS_OPEN, '2026-12-24T11:00:00Z', '2026-12-25T10:00:00.000Z'],
  ])('%s', (_n, paidAt, slot, rules, now, start) => {
    const window = preOrderWindow(new Date(paidAt), slot, rules, new Date(now ?? paidAt));
    expect([window.slot, window.start.toISOString()]).toEqual([slot, start]);
  });
});
