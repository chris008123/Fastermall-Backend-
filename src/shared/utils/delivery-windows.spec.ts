import {
  checkoutWindows,
  isDeliveryDay,
  allowedWindows,
  assignWindow,
  nextWindow,
  nextWindows,
  presentWindow,
  windowLabel,
  windowStartingAt,
} from './delivery-windows';

// Ghana time is UTC (no offset, no daylight saving), so 'Z' times below are
// Ghana times.
const at = (iso: string) => new Date(iso);
const iso = (w: { start: Date; end: Date }) => [w.start.toISOString(), w.end.toISOString()];

describe('assignWindow (order time -> delivery window)', () => {
  it.each([
    ['00:00', '2026-11-08T10:00:00.000Z', '2026-11-08T12:00:00.000Z'],
    ['08:59', '2026-11-08T10:00:00.000Z', '2026-11-08T12:00:00.000Z'],
    ['09:00', '2026-11-08T16:00:00.000Z', '2026-11-08T18:00:00.000Z'],
    ['12:30', '2026-11-08T16:00:00.000Z', '2026-11-08T18:00:00.000Z'],
    ['14:59', '2026-11-08T16:00:00.000Z', '2026-11-08T18:00:00.000Z'],
    ['15:00', '2026-11-09T10:00:00.000Z', '2026-11-09T12:00:00.000Z'],
    ['23:59', '2026-11-09T10:00:00.000Z', '2026-11-09T12:00:00.000Z'],
  ])('an order at %s on 8 Nov is delivered %s – %s', (time, start, end) => {
    expect(iso(assignWindow(at(`2026-11-08T${time}:00Z`)))).toEqual([start, end]);
  });

  it('seconds do not move an order across a cut-off', () => {
    expect(assignWindow(at('2026-11-08T08:59:59.999Z')).slot).toBe('MORNING');
    expect(assignWindow(at('2026-11-08T14:59:59.999Z')).slot).toBe('AFTERNOON');
  });

  it('after 15:00 on the last day of a month or year goes to the 1st', () => {
    expect(iso(assignWindow(at('2026-11-30T16:00:00Z')))[0]).toBe('2026-12-01T10:00:00.000Z');
    expect(iso(assignWindow(at('2026-12-31T20:00:00Z')))[0]).toBe('2027-01-01T10:00:00.000Z');
  });
});

describe('next windows (rescheduling)', () => {
  it('the requirement example: 8 Nov morning -> 8 Nov afternoon -> 9 Nov morning', () => {
    const original = assignWindow(at('2026-11-08T07:30:00Z'));
    expect(allowedWindows(original).map(iso)).toEqual([
      ['2026-11-08T10:00:00.000Z', '2026-11-08T12:00:00.000Z'],
      ['2026-11-08T16:00:00.000Z', '2026-11-08T18:00:00.000Z'],
      ['2026-11-09T10:00:00.000Z', '2026-11-09T12:00:00.000Z'],
    ]);
  });

  it('from an afternoon: next morning, then next afternoon', () => {
    const original = assignWindow(at('2026-11-08T10:00:00Z'));
    expect(nextWindows(original, 2).map((w) => [w.slot, w.start.toISOString()])).toEqual([
      ['MORNING', '2026-11-09T10:00:00.000Z'],
      ['AFTERNOON', '2026-11-09T16:00:00.000Z'],
    ]);
  });

  it('crosses month ends', () => {
    expect(nextWindow(assignWindow(at('2026-11-30T12:00:00Z'))).start.toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });
});

describe('windowStartingAt', () => {
  it('rebuilds a stored window from its start, and rejects anything else', () => {
    expect(windowStartingAt(at('2026-11-08T16:00:00Z'))).toMatchObject({ slot: 'AFTERNOON' });
    expect(windowStartingAt(at('2026-11-08T10:00:00Z'))?.end.toISOString()).toBe('2026-11-08T12:00:00.000Z');
    expect(windowStartingAt(at('2026-11-08T11:00:00Z'))).toBeNull();
    expect(windowStartingAt(at('2026-11-08T10:00:01Z'))).toBeNull();
    expect(windowStartingAt(new Date('garbage'))).toBeNull();
  });
});

describe('labels', () => {
  it('reads in Ghana time', () => {
    const w = assignWindow(at('2026-11-08T07:00:00Z'));
    expect(windowLabel(w)).toBe('Sun 8 Nov, 10:00 AM – 12:00 PM');
    expect(presentWindow(nextWindow(w))).toEqual({
      slot: 'AFTERNOON',
      start: '2026-11-08T16:00:00.000Z',
      end: '2026-11-08T18:00:00.000Z',
      label: 'Sun 8 Nov, 4:00 PM – 6:00 PM',
    });
  });
});

describe('checkoutWindows', () => {
  it('offers the earliest window and the five after it (three days)', () => {
    const list = checkoutWindows(new Date('2026-12-02T10:30:00Z'));
    expect(list.map((w) => `${w.start.toISOString().slice(5, 13)} ${w.slot}`)).toEqual([
      '12-02T16 AFTERNOON',
      '12-03T10 MORNING',
      '12-03T16 AFTERNOON',
      '12-04T10 MORNING',
      '12-04T16 AFTERNOON',
      '12-05T10 MORNING',
    ]);
  });
});

describe('closed delivery days', () => {
  // 6 Dec 2026 is a Sunday.
  const sundays = { closedWeekdays: [0], closedDates: [] };

  it('skips a closed weekday at checkout', () => {
    const list = checkoutWindows(new Date('2026-12-05T16:00:00Z'), sundays); // Saturday 4 PM
    expect(list.map((w) => `${w.start.toISOString().slice(5, 13)} ${w.slot}`)).toEqual([
      '12-07T10 MORNING',
      '12-07T16 AFTERNOON',
      '12-08T10 MORNING',
      '12-08T16 AFTERNOON',
      '12-09T10 MORNING',
      '12-09T16 AFTERNOON',
    ]);
  });

  it('skips a holiday, and a closed first day', () => {
    const rules = { closedWeekdays: [], closedDates: ['2026-12-02', '2026-12-03'] };
    const list = checkoutWindows(new Date('2026-12-02T08:00:00Z'), rules);
    expect(list[0].start.toISOString()).toBe('2026-12-04T10:00:00.000Z');
    expect(isDeliveryDay(new Date('2026-12-25T10:00:00Z'), { closedWeekdays: [], closedDates: ['2026-12-25'] })).toBe(false);
  });

  it('rescheduling offers the next two windows on open days, keeping the original', () => {
    const saturdayPm = checkoutWindows(new Date('2026-12-05T10:00:00Z'))[0]; // Sat 4 PM
    const allowed = allowedWindows(saturdayPm, sundays);
    expect(allowed.map((w) => w.start.toISOString())).toEqual([
      '2026-12-05T16:00:00.000Z',
      '2026-12-07T10:00:00.000Z',
      '2026-12-07T16:00:00.000Z',
    ]);
  });

  it('every day closed: nothing to offer', () => {
    expect(checkoutWindows(new Date('2026-12-02T08:00:00Z'), { closedWeekdays: [0, 1, 2, 3, 4, 5, 6], closedDates: [] })).toEqual([]);
  });
});

