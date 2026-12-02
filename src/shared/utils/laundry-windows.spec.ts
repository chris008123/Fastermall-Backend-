import {
  laundryPickupWindow,
  laundryReturnWindow,
  laundryWindowStartingAt,
  withLaundryWindows,
} from './laundry-windows';

const at = (iso: string) => new Date(iso);

describe('laundry windows (5–8 PM collection and return)', () => {
  it('an order at 2 PM is collected 5–8 PM today and returned 5–8 PM tomorrow', () => {
    const pickup = laundryPickupWindow(at('2026-12-02T14:00:00Z'));
    expect(pickup.start).toEqual(at('2026-12-02T17:00:00Z'));
    expect(pickup.end).toEqual(at('2026-12-02T20:00:00Z'));
    const back = laundryReturnWindow(pickup);
    expect(back.start).toEqual(at('2026-12-03T17:00:00Z'));
    expect(back.end).toEqual(at('2026-12-03T20:00:00Z'));
  });

  it('an order early in the morning is still collected the same evening', () => {
    expect(laundryPickupWindow(at('2026-12-02T00:05:00Z')).start).toEqual(at('2026-12-02T17:00:00Z'));
  });

  it('at or after the 5 PM cut-off it is collected tomorrow evening', () => {
    expect(laundryPickupWindow(at('2026-12-02T16:59:00Z')).start).toEqual(at('2026-12-02T17:00:00Z'));
    expect(laundryPickupWindow(at('2026-12-02T17:00:00Z')).start).toEqual(at('2026-12-03T17:00:00Z'));
    expect(laundryPickupWindow(at('2026-12-02T23:30:00Z')).start).toEqual(at('2026-12-03T17:00:00Z'));
  });

  it('the admin can move the cut-off (e.g. 7 PM)', () => {
    expect(laundryPickupWindow(at('2026-12-02T18:00:00Z'), 19).start).toEqual(at('2026-12-02T17:00:00Z'));
    expect(laundryPickupWindow(at('2026-12-02T19:00:00Z'), 19).start).toEqual(at('2026-12-03T17:00:00Z'));
  });

  it('crosses month ends', () => {
    const pickup = laundryPickupWindow(at('2026-12-31T18:00:00Z'));
    expect(pickup.start).toEqual(at('2027-01-01T17:00:00Z'));
    expect(laundryReturnWindow(pickup).start).toEqual(at('2027-01-02T17:00:00Z'));
  });

  it('recognises only stored 5 PM starts', () => {
    expect(laundryWindowStartingAt(at('2026-12-02T17:00:00Z'))?.end).toEqual(at('2026-12-02T20:00:00Z'));
    expect(laundryWindowStartingAt(at('2026-12-02T10:00:00Z'))).toBeNull();
    expect(laundryWindowStartingAt(null)).toBeNull();
  });

  it('adds labelled windows to an order', () => {
    const out = withLaundryWindows({ id: 'l1', pickupAt: at('2026-12-02T17:00:00Z'), deliverAt: at('2026-12-03T17:00:00Z') });
    expect(out.pickupWindow).toEqual({
      start: '2026-12-02T17:00:00.000Z',
      end: '2026-12-02T20:00:00.000Z',
      label: 'Wed 2 Dec, 5:00 PM – 8:00 PM',
    });
    expect(out.returnWindow?.label).toBe('Thu 3 Dec, 5:00 PM – 8:00 PM');
    expect(withLaundryWindows({ pickupAt: null, deliverAt: null }).pickupWindow).toBeNull();
  });
});
