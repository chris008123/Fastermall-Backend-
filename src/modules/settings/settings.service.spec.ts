import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { StaffRole } from '@prisma/client';
import { normalizeWhatsAppNumber, SettingsService, whatsappUrl } from './settings.service';
import { SettingsController } from './settings.controller';
import { ROLES_KEY } from '../../shared/decorators/roles.decorator';
import { RolesGuard } from '../../shared/guards/roles.guard';

function setup(rows: any[] = []) {
  const prisma: any = {
    platformSetting: { findMany: jest.fn().mockResolvedValue(rows), upsert: jest.fn().mockReturnValue('op') },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const config: any = { get: jest.fn((k: string) => (k === 'orders.marketplaceDeliveryFee' ? 7 : undefined)) };
  return { svc: new SettingsService(prisma, config), prisma };
}

describe('SettingsService', () => {
  it('uses env / previous hard-coded defaults when nothing is stored', async () => {
    const { svc } = setup();
    expect(await svc.getAll()).toEqual({
      marketplaceDeliveryFee: 7,
      laundryPickupFee: 5,
      partnerEarningPerDelivery: 15,
      maintenanceMode: false,
      maintenanceMessage: expect.any(String),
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
    });
  });

  it('accepts everyday 2-decimal fees that floating point gets slightly wrong (4.35, 8.20, 0.29)', async () => {
    for (const fee of [4.35, 8.2, 0.29, 1.15, 9.95]) {
      const { svc } = setup([{ key: 'laundryPickupFee', value: fee }]);
      expect((await svc.getAll()).laundryPickupFee).toBe(fee);
    }
    const { svc } = setup([{ key: 'laundryPickupFee', value: 1.234 }]);
    expect((await svc.getAll()).laundryPickupFee).toBe(5); // 3 decimals: ignored, default used
  });

  it('partnerDocumentsRequired is a stored true/false switch', async () => {
    expect((await setup([{ key: 'partnerDocumentsRequired', value: true }]).svc.getAll()).partnerDocumentsRequired).toBe(true);
    expect((await setup([{ key: 'partnerDocumentsRequired', value: 'yes' }]).svc.getAll()).partnerDocumentsRequired).toBe(false);
  });

  it('stored values win; invalid or unknown stored rows are ignored', async () => {
    const { svc } = setup([
      { key: 'laundryPickupFee', value: 8.5 },
      { key: 'partnerEarningPerDelivery', value: -3 },
      { key: 'somethingElse', value: 1 },
    ]);
    const s = await svc.getAll();
    expect(s.laundryPickupFee).toBe(8.5);
    expect(s.partnerEarningPerDelivery).toBe(15);
    expect(s).not.toHaveProperty('somethingElse');
  });

  it('falls back to defaults if the table is unreadable, and retries next time', async () => {
    const { svc, prisma } = setup();
    prisma.platformSetting.findMany.mockRejectedValueOnce(new Error('relation does not exist'));
    expect((await svc.getAll()).marketplaceDeliveryFee).toBe(7);
    prisma.platformSetting.findMany.mockResolvedValueOnce([{ key: 'marketplaceDeliveryFee', value: 9 }]);
    expect((await svc.getAll()).marketplaceDeliveryFee).toBe(9);
  });

  it('caches reads, and an update clears the cache', async () => {
    const { svc, prisma } = setup();
    await svc.getAll();
    await svc.getAll();
    expect(prisma.platformSetting.findMany).toHaveBeenCalledTimes(1);
    await svc.update({ maintenanceMode: true }, 'a1');
    expect(prisma.platformSetting.findMany).toHaveBeenCalledTimes(2);
  });

  it('validates everything before saving anything', async () => {
    const { svc, prisma } = setup();
    await expect(svc.update({}, 'a1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update({ laundryPickupFee: 5, nope: 1 }, 'a1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update({ laundryPickupFee: 1.005 }, 'a1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update({ maintenanceMode: 'yes' }, 'a1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    await svc.update({ laundryPickupFee: 6, maintenanceMode: false }, 'a1');
    expect(prisma.platformSetting.upsert).toHaveBeenCalledWith({
      where: { key: 'laundryPickupFee' },
      create: { key: 'laundryPickupFee', value: 6, updatedById: 'a1' },
      update: { value: 6, updatedById: 'a1' },
    });
  });

  it('maintenance mode blocks ordering with the admin message', async () => {
    const { svc } = setup([
      { key: 'maintenanceMode', value: true },
      { key: 'maintenanceMessage', value: 'Back at 6pm' },
    ]);
    await expect(svc.assertOrderingOpen()).rejects.toThrow(new ServiceUnavailableException('Back at 6pm'));
    await expect(setup().svc.assertOrderingOpen()).resolves.toBeUndefined();
  });
});

describe('WhatsApp contact number', () => {
  it.each([
    ['+233 24 123 4567', '233241234567'],
    ['0241234567', '233241234567'],
    ['233241234567', '233241234567'],
    ['00233-24-123-4567', '233241234567'],
    ['(024) 123 4567', '233241234567'],
    ['', ''],
  ])('normalizes %p to %p', (input, out) => {
    expect(normalizeWhatsAppNumber(input)).toBe(out);
  });

  it('builds the wa.me link, or null without a number', () => {
    expect(whatsappUrl('233241234567')).toBe('https://wa.me/233241234567');
    expect(whatsappUrl('')).toBeNull();
    expect(whatsappUrl(null)).toBeNull();
  });

  it('is stored normalized, and can be cleared with an empty string', async () => {
    const { svc, prisma } = setup();
    await svc.update({ whatsappContactNumber: '+233 24 123 4567' }, 'a1');
    expect(prisma.platformSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ key: 'whatsappContactNumber', value: '233241234567' }) }),
    );
    await svc.update({ whatsappContactNumber: '' }, 'a1');
    expect(prisma.platformSetting.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({ update: { value: '', updatedById: 'a1' } }),
    );
  });

  it('refuses something that is not a phone number, saving nothing', async () => {
    const { svc, prisma } = setup();
    for (const bad of ['12345', 'call me', '0' + '1'.repeat(20), 233241234567 as any]) {
      await expect(svc.update({ whatsappContactNumber: bad }, 'a1')).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('SettingsController', () => {
  it('public settings hide the message unless maintenance is on, and never include partner pay', async () => {
    const { svc } = setup();
    const res = await new SettingsController(svc).publicSettings();
    expect(res).toEqual({
      marketplaceDeliveryFee: 7,
      laundryPickupFee: 5,
      maintenanceMode: false,
      maintenanceMessage: null,
      acceptedPaymentMethods: ['MOBILE_MONEY', 'CARD'],
      whatsappContactNumber: null,
      whatsappUrl: null,
      laundryHours: { start: '17:00', end: '20:00', sameDayCutoff: '17:00' },
      marketplaceCommitment: {
        enabled: false,
        fees: { NORMAL: 15, MEDIUM: 30, HEAVY: 50 },
        discountPercent: 0,
        payOnDeliveryMethods: ['MOBILE_MONEY', 'CARD'],
      },
      marketplaceDeliveryDays: { closedWeekdays: [], closedDates: [] },
    });
  });

  it('delivery days: tidies the lists and refuses bad values', async () => {
    const { svc, prisma } = setup();
    await svc.update({ marketplaceClosedWeekdays: [0, 6, 0], marketplaceClosedDates: ['2026-12-26', '2026-12-25'] }, 'a1');
    const saved = prisma.platformSetting.upsert.mock.calls.map((c: any) => [c[0].where.key, c[0].create.value]);
    expect(saved).toEqual([
      ['marketplaceClosedWeekdays', [0, 6]],
      ['marketplaceClosedDates', ['2026-12-25', '2026-12-26']],
    ]);
    for (const bad of [
      { marketplaceClosedWeekdays: [7] },
      { marketplaceClosedWeekdays: [0, 1, 2, 3, 4, 5, 6] }, // every day closed
      { marketplaceClosedDates: ['2026-02-30'] },
      { marketplaceClosedDates: ['25/12/2026'] },
      { marketplaceWindowCapacity: -1 },
      { marketplaceWindowCapacity: 2.5 },
    ]) {
      await expect(svc.update(bad, 'a1')).rejects.toThrow();
    }
  });

  it('public settings list only upcoming closed dates', async () => {
    const { svc } = setup([
      { key: 'marketplaceClosedWeekdays', value: [0] },
      { key: 'marketplaceClosedDates', value: ['2020-01-01', '2999-12-25'] },
    ]);
    expect((await new SettingsController(svc).publicSettings()).marketplaceDeliveryDays).toEqual({
      closedWeekdays: [0],
      closedDates: ['2999-12-25'],
    });
  });

  it('a stored laundry cut-off of 19 is used; 21 is refused', async () => {
    const { svc } = setup([{ key: 'laundryPickupCutoffHour', value: 19 }]);
    expect((await new SettingsController(svc).publicSettings()).laundryHours.sameDayCutoff).toBe('19:00');
    await expect(svc.update({ laundryPickupCutoffHour: 21 }, 'a1')).rejects.toThrow();
  });

  it('public settings give the WhatsApp link once a number is set', async () => {
    const { svc } = setup([{ key: 'whatsappContactNumber', value: '233241234567' }]);
    const res = await new SettingsController(svc).publicSettings();
    expect(res).toMatchObject({ whatsappContactNumber: '233241234567', whatsappUrl: 'https://wa.me/233241234567' });
  });

  it.each(['getAll', 'update'])('%s is ADMIN only', (name) => {
    const handler = (SettingsController.prototype as any)[name];
    expect(new Reflector().get(ROLES_KEY, handler)).toEqual([StaffRole.ADMIN]);
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(RolesGuard);
  });

  it('public settings need no login', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, SettingsController.prototype.publicSettings)).toBeUndefined();
  });
});
