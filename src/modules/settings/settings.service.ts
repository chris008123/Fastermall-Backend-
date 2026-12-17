import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/**
 * Platform settings an admin can change without a redeploy. Each value has a
 * default (from env / the previous hard-coded value), used whenever no row is
 * stored or the settings table can't be read, so a settings problem never
 * breaks ordering.
 */
export interface PlatformSettings {
  /** Flat delivery fee on marketplace orders (GHS). */
  marketplaceDeliveryFee: number;
  /** Fee when a laundry order is collected from the customer (GHS). */
  laundryPickupFee: number;
  /** What a delivery partner earns per completed delivery (GHS). */
  partnerEarningPerDelivery: number;
  /** When on, customers can't place new orders or laundry orders. */
  maintenanceMode: boolean;
  /** Shown to customers while maintenance mode is on. */
  maintenanceMessage: string;
  /**
   * The manager's WhatsApp number for "Contact us", in international form
   * without + (e.g. 233241234567). Empty until an admin sets it.
   */
  whatsappContactNumber: string;
  /**
   * When on, a delivery partner can only go online and take deliveries once
   * every document their partner type needs (ID and photo; plus licence,
   * registration and insurance for motorcycles) is approved and unexpired.
   * Off by default so partners already working aren't blocked the moment
   * this ships: turn it on once they've uploaded their papers.
   */
  partnerDocumentsRequired: boolean;
  /**
   * Laundry is collected and returned 5–8 PM. An order placed before this
   * hour (Ghana time) is collected the same evening, otherwise the next one.
   * 0–20; default 17 (5 PM).
   */
  laundryPickupCutoffHour: number;
  /**
   * Marketplace commitment. When on, a marketplace customer pays only the
   * delivery fee online at checkout (the fee of the heaviest item's weight
   * class, once per order, less the seasonal discount) and pays for the items
   * by Mobile Money on delivery. Off by default: switch it on once the
   * customer app can pay the balance on delivery.
   */
  marketplaceCommitmentEnabled: boolean;
  /** Delivery (commitment) fee per weight class, GHS. */
  commitmentFeeNormal: number;
  commitmentFeeMedium: number;
  commitmentFeeHeavy: number;
  /** Seasonal discount on the commitment fee, 0–100 %. */
  commitmentDiscountPercent: number;
  /**
   * Most marketplace orders one delivery window can take (each morning and
   * each afternoon window counts on its own). 0 = no limit. A full window is
   * no longer offered at checkout or for rescheduling.
   */
  marketplaceWindowCapacity: number;
  /** Weekdays with no marketplace deliveries: 0 = Sunday ... 6 = Saturday. */
  marketplaceClosedWeekdays: number[];
  /** Single days with no marketplace deliveries (holidays), "YYYY-MM-DD". */
  marketplaceClosedDates: string[];
  /**
   * Whether customers can send pre-order requests for a quote. On by default
   * for apps from before 16 Dec 2026; switch it off once the app that
   * pre-orders products directly is out. Quotes already sent still work.
   */
  customPreOrdersEnabled: boolean;
}

export type SettingKey = keyof PlatformSettings;

/**
 * Turns what an admin types into the form wa.me needs: digits only, country
 * code first, no +. "+233 24 123 4567", "0241234567" (Ghana local) and
 * "233241234567" all become "233241234567". Other values pass through and
 * are then checked by the rule below.
 */
export function normalizeWhatsAppNumber(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const digits = value.trim().replace(/[\s\-().]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (/^0\d{9}$/.test(digits)) return `233${digits.slice(1)}`;
  return digits;
}

/** https://wa.me/<number>, or null when no number is set. */
export function whatsappUrl(number: string | null | undefined): string | null {
  return number ? `https://wa.me/${number}` : null;
}

const MONEY_MAX = 10_000;
const CACHE_MS = 30_000;

type Rule = (v: unknown) => string | null;
// Two decimals, compared in pesewas: 4.35 * 100 is 434.99999999999994 in
// floating point, so an exact comparison would refuse ordinary amounts.
const money: Rule = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MONEY_MAX && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6
    ? null
    : `must be an amount between 0 and ${MONEY_MAX} with at most 2 decimals`;
const RULES: Record<SettingKey, Rule> = {
  marketplaceDeliveryFee: money,
  laundryPickupFee: money,
  partnerEarningPerDelivery: money,
  maintenanceMode: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  maintenanceMessage: (v) => (typeof v === 'string' && v.length <= 300 ? null : 'must be text of at most 300 characters'),
  // Empty clears it. Otherwise 10 to 15 digits with the country code.
  whatsappContactNumber: (v) =>
    typeof v === 'string' && (v === '' || /^[1-9]\d{9,14}$/.test(v))
      ? null
      : 'must be a phone number with its country code, e.g. 233241234567 (or empty to remove it)',
  partnerDocumentsRequired: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  laundryPickupCutoffHour: (v) =>
    Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 20 ? null : 'must be a whole hour from 0 to 20',
  marketplaceCommitmentEnabled: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  commitmentFeeNormal: money,
  commitmentFeeMedium: money,
  commitmentFeeHeavy: money,
  commitmentDiscountPercent: (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6
      ? null
      : 'must be a percentage from 0 to 100 with at most 2 decimals',
  marketplaceWindowCapacity: (v) =>
    Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000 ? null : 'must be a whole number from 0 (no limit) to 10000',
  marketplaceClosedWeekdays: (v) =>
    Array.isArray(v) && v.length < 7 && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      ? null
      : 'must be a list of weekdays from 0 (Sunday) to 6 (Saturday), leaving at least one day open',
  marketplaceClosedDates: (v) =>
    Array.isArray(v) && v.length <= 200 && v.every((d) => typeof d === 'string' && isCalendarDate(d))
      ? null
      : 'must be a list of at most 200 dates written YYYY-MM-DD',
  customPreOrdersEnabled: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
};

/** A real calendar day written YYYY-MM-DD (so 2026-02-30 is refused). */
function isCalendarDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// Sorted, without repeats, so the stored list is tidy whatever order it came in.
const uniqueSorted = (v: unknown) =>
  Array.isArray(v) ? [...new Set(v)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) : v;

// Applied to incoming values before the rules run.
const NORMALIZE: Partial<Record<SettingKey, (v: unknown) => unknown>> = {
  whatsappContactNumber: normalizeWhatsAppNumber,
  marketplaceClosedWeekdays: uniqueSorted,
  marketplaceClosedDates: uniqueSorted,
};
export const SETTING_KEYS = Object.keys(RULES) as SettingKey[];

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  private cache: { at: number; value: PlatformSettings } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  defaults(): PlatformSettings {
    return {
      marketplaceDeliveryFee: Number(this.config.get<number>('orders.marketplaceDeliveryFee') ?? 5),
      laundryPickupFee: 5,
      partnerEarningPerDelivery: 15,
      maintenanceMode: false,
      maintenanceMessage: 'Fastermall is down for maintenance. Please try again shortly.',
      whatsappContactNumber: '',
      partnerDocumentsRequired: false,
      laundryPickupCutoffHour: 17,
      marketplaceCommitmentEnabled: false,
      commitmentFeeNormal: 15,
      commitmentFeeMedium: 30,
      commitmentFeeHeavy: 50,
      commitmentDiscountPercent: 0,
      marketplaceWindowCapacity: 0,
      marketplaceClosedWeekdays: [],
      marketplaceClosedDates: [],
      customPreOrdersEnabled: true,
    };
  }

  async getAll(): Promise<PlatformSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const value = this.defaults();
    try {
      const rows = await this.prisma.platformSetting.findMany();
      for (const row of rows) {
        const key = row.key as SettingKey;
        if (key in RULES && RULES[key](row.value) === null) (value as any)[key] = row.value;
      }
    } catch (e) {
      this.logger.error(`Settings read failed, using defaults: ${(e as Error).message}`);
      return value; // not cached, so it's retried next time
    }
    this.cache = { at: Date.now(), value };
    return value;
  }

  async get<K extends SettingKey>(key: K): Promise<PlatformSettings[K]> {
    return (await this.getAll())[key];
  }

  /** Validates every given key first; nothing is saved if any is invalid. */
  async update(changes: Record<string, unknown>, staffId: string): Promise<PlatformSettings> {
    const entries = Object.entries(changes ?? {}).map(
      ([key, v]) => [key, NORMALIZE[key as SettingKey]?.(v) ?? v] as [string, unknown],
    );
    if (entries.length === 0) throw new BadRequestException('Nothing to update');
    const errors: string[] = [];
    for (const [key, v] of entries) {
      if (!(key in RULES)) errors.push(`Unknown setting "${key}"`);
      else {
        const err = RULES[key as SettingKey](v);
        if (err) errors.push(`${key} ${err}`);
      }
    }
    if (errors.length) throw new BadRequestException(errors);

    // Turning the commitment on charges each order the fee of its heaviest
    // item, so every product must have had its weight class checked first.
    const switchingOn = entries.some(([key, v]) => key === 'marketplaceCommitmentEnabled' && v === true);
    if (switchingOn && !(await this.getAll()).marketplaceCommitmentEnabled) {
      const unchecked = await this.prisma.product.count({ where: { massClassSetAt: null } });
      if (unchecked > 0) {
        throw new ConflictException({
          message: `${unchecked} product${unchecked === 1 ? ' has' : 's have'} no weight class set yet. Set NORMAL, MEDIUM or HEAVY on each (see the unclassified products list) before turning this on.`,
          code: 'PRODUCTS_WITHOUT_WEIGHT_CLASS',
          count: unchecked,
        });
      }
    }

    await this.prisma.$transaction(
      entries.map(([key, v]) =>
        this.prisma.platformSetting.upsert({
          where: { key },
          create: { key, value: v as Prisma.InputJsonValue, updatedById: staffId },
          update: { value: v as Prisma.InputJsonValue, updatedById: staffId },
        }),
      ),
    );
    this.cache = null;
    return this.getAll();
  }

  /** Throws the maintenance message when customers can't order right now. */
  async assertOrderingOpen() {
    const s = await this.getAll();
    if (s.maintenanceMode) throw new ServiceUnavailableException(s.maintenanceMessage);
  }
}
