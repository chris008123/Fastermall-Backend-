import { SettingsService } from '../settings/settings.service';
import { MarketplaceService } from './marketplace.service';

// A product's weight class counts as checked only once an admin sends it.
// The commitment can't be switched on while unchecked products are left, and
// while it is on, a new product must come with its weight class.

describe('Product weight class is recorded when an admin sets it', () => {
  const make = (commitmentOn = false) => {
    const prisma: any = {
      product: {
        create: jest.fn(async ({ data }) => data),
        update: jest.fn(async ({ data }) => data),
        findUnique: jest.fn().mockResolvedValue({ id: 'p1' }),
        findMany: jest.fn().mockResolvedValue([{ id: 'p1', name: 'Fridge', massClass: 'NORMAL', stock: 2 }]),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const settings = { getAll: jest.fn().mockResolvedValue({ marketplaceCommitmentEnabled: commitmentOn }) };
    return { svc: new MarketplaceService(prisma, undefined, settings as any), prisma };
  };

  it('stamps massClassSetAt on create and update when massClass is sent, even NORMAL', async () => {
    const { svc } = make();
    await expect(svc.createProduct({ name: 'Cups', massClass: 'NORMAL' } as any)).resolves.toMatchObject({
      massClassSetAt: expect.any(Date),
    });
    await expect(svc.updateProduct('p1', { massClass: 'HEAVY' } as any)).resolves.toMatchObject({
      massClass: 'HEAVY',
      massClassSetAt: expect.any(Date),
    });
  });

  it('leaves it unset when massClass is not sent', async () => {
    const { svc } = make();
    expect(await svc.createProduct({ name: 'Cups' } as any)).not.toHaveProperty('massClassSetAt');
    expect(await svc.updateProduct('p1', { price: 10 } as any)).not.toHaveProperty('massClassSetAt');
  });

  it('requires the weight class on new products while the commitment is on', async () => {
    const { svc, prisma } = make(true);
    await expect(svc.createProduct({ name: 'Fridge' } as any)).rejects.toMatchObject({
      response: { code: 'WEIGHT_CLASS_REQUIRED' },
    });
    expect(prisma.product.create).not.toHaveBeenCalled();
    await expect(svc.createProduct({ name: 'Fridge', massClass: 'HEAVY' } as any)).resolves.toBeDefined();
  });

  it('lists the products nobody has checked', async () => {
    const { svc, prisma } = make();
    await expect(svc.unclassifiedProducts()).resolves.toEqual({
      data: [{ id: 'p1', name: 'Fridge', massClass: 'NORMAL', stock: 2 }],
      total: 1,
    });
    expect(prisma.product.count).toHaveBeenCalledWith({ where: { massClassSetAt: null } });
  });
});

describe('Switching the commitment on', () => {
  const make = (unchecked: number, alreadyOn = false) => {
    const prisma: any = {
      platformSetting: {
        findMany: jest.fn().mockResolvedValue(alreadyOn ? [{ key: 'marketplaceCommitmentEnabled', value: true }] : []),
        upsert: jest.fn().mockReturnValue('op'),
      },
      product: { count: jest.fn().mockResolvedValue(unchecked) },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    return { svc: new SettingsService(prisma, { get: jest.fn() } as any), prisma };
  };

  it('is refused while some products have no weight class set', async () => {
    const { svc, prisma } = make(3);
    await expect(svc.update({ marketplaceCommitmentEnabled: true }, 'admin1')).rejects.toMatchObject({
      response: { code: 'PRODUCTS_WITHOUT_WEIGHT_CLASS', count: 3 },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('goes through once every product is checked', async () => {
    const { svc, prisma } = make(0);
    await svc.update({ marketplaceCommitmentEnabled: true }, 'admin1');
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('does not block saving when it is already on, or switching it off', async () => {
    const on = make(3, true);
    await on.svc.update({ marketplaceCommitmentEnabled: true }, 'admin1');
    expect(on.prisma.product.count).not.toHaveBeenCalled();
    const off = make(3);
    await off.svc.update({ marketplaceCommitmentEnabled: false }, 'admin1');
    expect(off.prisma.product.count).not.toHaveBeenCalled();
  });
});
