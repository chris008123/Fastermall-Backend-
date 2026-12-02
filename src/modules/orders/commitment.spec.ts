import { commitmentFee, commitmentFeeTable, heaviestClass } from './commitment';

const settings = (discount = 0) => ({
  commitmentFeeNormal: 15,
  commitmentFeeMedium: 30,
  commitmentFeeHeavy: 50,
  commitmentDiscountPercent: discount,
});

describe('marketplace commitment fee', () => {
  it('charges the heaviest item once', () => {
    expect(commitmentFee(['NORMAL', 'NORMAL'], settings())).toEqual({ massClass: 'NORMAL', fee: 15 });
    expect(commitmentFee(['NORMAL', 'MEDIUM', 'NORMAL'], settings())).toEqual({ massClass: 'MEDIUM', fee: 30 });
    expect(commitmentFee(['MEDIUM', 'HEAVY', 'NORMAL'], settings())).toEqual({ massClass: 'HEAVY', fee: 50 });
  });

  it('treats an unknown class as NORMAL', () => {
    expect(heaviestClass([null, undefined])).toBe('NORMAL');
    expect(heaviestClass([])).toBe('NORMAL');
  });

  it('applies the seasonal discount, rounded to the pesewa', () => {
    expect(commitmentFee(['HEAVY'], settings(20)).fee).toBe(40);
    expect(commitmentFee(['NORMAL'], settings(12.5)).fee).toBe(13.13); // 13.125 -> 13.13
    expect(commitmentFee(['MEDIUM'], settings(100)).fee).toBe(0);
  });

  it('uses the amounts the admin set', () => {
    expect(commitmentFeeTable({ ...settings(10), commitmentFeeMedium: 25 })).toEqual({ NORMAL: 13.5, MEDIUM: 22.5, HEAVY: 45 });
  });
});
