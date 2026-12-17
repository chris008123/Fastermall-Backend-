import { MassClass } from '@prisma/client';

/**
 * Marketplace commitment (agreed 20 Nov and 2 Dec 2026).
 *
 * The customer commits to a marketplace order by paying only its delivery
 * fee online at checkout; the items are paid by Mobile Money on delivery.
 * The fee depends on the heaviest item's weight class and is charged once
 * per order, less the admin's seasonal discount:
 *
 *   NORMAL 15 · MEDIUM 30 · HEAVY 50 GHS (defaults, admin-editable)
 *
 * Money is worked out in whole pesewas so there is no float drift.
 */
export interface CommitmentSettings {
  commitmentFeeNormal: number;
  commitmentFeeMedium: number;
  commitmentFeeHeavy: number;
  commitmentDiscountPercent: number;
}

const WEIGHT: Record<MassClass, number> = { NORMAL: 0, MEDIUM: 1, HEAVY: 2 };

/** The heaviest class among the items (NORMAL for an empty list). */
export function heaviestClass(classes: (MassClass | null | undefined)[]): MassClass {
  return classes.reduce<MassClass>(
    (top, c) => (c && WEIGHT[c] > WEIGHT[top] ? c : top),
    MassClass.NORMAL,
  );
}

/** The fee settings, with the defaults when none can be read. */
export function commitmentSettings(s?: Partial<CommitmentSettings> | null): CommitmentSettings {
  return {
    commitmentFeeNormal: s?.commitmentFeeNormal ?? 15,
    commitmentFeeMedium: s?.commitmentFeeMedium ?? 30,
    commitmentFeeHeavy: s?.commitmentFeeHeavy ?? 50,
    commitmentDiscountPercent: s?.commitmentDiscountPercent ?? 0,
  };
}

/** One class's fee after the discount, in GHS (2 decimals). */
export function feeForClass(massClass: MassClass, s: CommitmentSettings): number {
  const base = {
    NORMAL: s.commitmentFeeNormal,
    MEDIUM: s.commitmentFeeMedium,
    HEAVY: s.commitmentFeeHeavy,
  }[massClass];
  const pesewas = Math.round(base * 100);
  const discounted = Math.round((pesewas * (100 - s.commitmentDiscountPercent)) / 100);
  return discounted / 100;
}

/** The order's commitment fee: the heaviest item's class, charged once. */
export function commitmentFee(classes: (MassClass | null | undefined)[], s: CommitmentSettings) {
  const massClass = heaviestClass(classes);
  return { massClass, fee: feeForClass(massClass, s) };
}

/** What the apps show: each class's fee after the discount. */
export function commitmentFeeTable(s: CommitmentSettings) {
  return {
    NORMAL: feeForClass(MassClass.NORMAL, s),
    MEDIUM: feeForClass(MassClass.MEDIUM, s),
    HEAVY: feeForClass(MassClass.HEAVY, s),
  };
}
