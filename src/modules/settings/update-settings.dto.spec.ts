import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { SETTING_KEYS } from './settings.service';

// The API runs with forbidNonWhitelisted: a setting missing from the DTO
// can't be changed at all. Every setting the service knows must be here.
describe('UpdateSettingsDto', () => {
  const opts = { whitelist: true, forbidNonWhitelisted: true };
  const sample: Record<string, unknown> = {
    marketplaceDeliveryFee: 5,
    laundryPickupFee: 5,
    partnerEarningPerDelivery: 15,
    maintenanceMode: false,
    maintenanceMessage: 'Back soon',
    whatsappContactNumber: '233241234567',
    partnerDocumentsRequired: true,
    laundryPickupCutoffHour: 17,
    marketplaceCommitmentEnabled: true,
    commitmentFeeNormal: 15,
    commitmentFeeMedium: 30,
    commitmentFeeHeavy: 50,
    commitmentDiscountPercent: 12.5,
    marketplaceWindowCapacity: 40,
    marketplaceClosedWeekdays: [0],
    marketplaceClosedDates: ['2026-12-25'],
    customPreOrdersEnabled: false,
  };

  it.each(SETTING_KEYS)('accepts %s', async (key) => {
    expect(key in sample).toBe(true);
    const dto = plainToInstance(UpdateSettingsDto, { [key]: sample[key] });
    expect(await validate(dto, opts)).toHaveLength(0);
  });

  it('custom pre-order requests are one of the settings', () => {
    expect(SETTING_KEYS).toContain('customPreOrdersEnabled');
  });

  it('refuses an unknown setting', async () => {
    const dto = plainToInstance(UpdateSettingsDto, { nope: 1 });
    expect((await validate(dto, opts)).length).toBeGreaterThan(0);
  });
});
