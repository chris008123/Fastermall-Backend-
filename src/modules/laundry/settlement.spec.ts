import { laundrySplit } from './settlement';

describe('laundrySplit', () => {
  it('keeps the commission and gives the vendor the rest', () => {
    expect(laundrySplit(100, 15)).toEqual({ commissionRate: 15, commissionAmount: 15, vendorEarning: 85 });
  });
  it('rounds to the pesewa without losing any', () => {
    const s = laundrySplit(33.33, 12.5); // 4.16625 -> 4.17
    expect(s.commissionAmount).toBe(4.17);
    expect(s.vendorEarning).toBe(29.16);
    expect(Math.round((s.commissionAmount + s.vendorEarning) * 100)).toBe(3333);
  });
  it('a vendor with no rate pays no commission', () => {
    expect(laundrySplit(50, null)).toEqual({ commissionRate: 0, commissionAmount: 0, vendorEarning: 50 });
  });
});
