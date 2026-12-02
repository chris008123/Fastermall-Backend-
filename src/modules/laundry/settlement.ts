/**
 * Laundry vendor settlement (2 Dec 2026: there is one vendor for now, the
 * maths lives here so more vendors need no change).
 *
 * On each order Fastermall keeps `commissionRate` % of the washing price
 * (laundryTotal); the vendor earns the rest. The pickup fee is not shared:
 * Fastermall runs collection and return. A vendor with no rate set pays no
 * commission (rate 0). Money is worked out in whole pesewas.
 *
 * A vendor's statement counts COMPLETED orders whose payment wasn't
 * refunded; what it is owed is those earnings less the payouts recorded.
 */
export function laundrySplit(laundryTotal: number, ratePercent: number | null | undefined) {
  const rate = Number(ratePercent ?? 0);
  const totalPesewas = Math.round(Number(laundryTotal) * 100);
  const commissionPesewas = Math.round((totalPesewas * rate) / 100);
  return {
    commissionRate: rate,
    commissionAmount: commissionPesewas / 100,
    vendorEarning: (totalPesewas - commissionPesewas) / 100,
  };
}
