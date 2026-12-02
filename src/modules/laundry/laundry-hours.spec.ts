import { BadRequestException } from '@nestjs/common';
import { LaundryService } from './laundry.service';

// Laundry is collected and returned only 5–8 PM (Ghana time = UTC).
function setup(now: string, cutoff = 17) {
  const prisma: any = {
    laundryOrder: {
      create: jest.fn(({ data }) => Promise.resolve({ id: 'new', ...data })),
      findMany: jest.fn().mockResolvedValue([]),
    },
    laundryCatalogItem: {
      findMany: jest.fn().mockResolvedValue([{ id: 'shirt', name: 'Shirt', unitPrice: '10.00', vendorId: 'fastermall-laundry' }]),
    },
    laundryVendor: { findUnique: jest.fn().mockResolvedValue({ status: 'APPROVED', isOpen: true, name: 'Fastermall Laundry' }) },
    staffUser: { findUnique: jest.fn().mockResolvedValue({ laundryVendorId: null }) },
  };
  const settings = {
    assertOrderingOpen: jest.fn(),
    get: jest.fn(async (k: string) => (k === 'laundryPickupCutoffHour' ? cutoff : 5)),
  };
  const svc = new LaundryService(prisma, { emit: jest.fn() } as any, {} as any, settings as any);
  jest.spyOn(svc as any, 'now').mockReturnValue(new Date(now));
  return { svc, prisma };
}

const order = { items: [{ catalogItemId: 'shirt', quantity: 1 }] } as any;

describe('LaundryService: 5–8 PM collection and return', () => {
  it('ordered at 2 PM: collected 5–8 PM today, back 5–8 PM tomorrow; app times are ignored', async () => {
    const { svc, prisma } = setup('2026-12-02T14:00:00Z');
    const res: any = await svc.createOrder('c1', { ...order, pickupAt: '2026-12-10T09:00:00Z', deliverAt: '2026-12-11T09:00:00Z' });
    expect(prisma.laundryOrder.create.mock.calls[0][0].data).toMatchObject({
      pickupAt: new Date('2026-12-02T17:00:00Z'),
      deliverAt: new Date('2026-12-03T17:00:00Z'),
    });
    expect(res.pickupWindow.label).toBe('Wed 2 Dec, 5:00 PM – 8:00 PM');
    expect(res.returnWindow.label).toBe('Thu 3 Dec, 5:00 PM – 8:00 PM');
  });

  it('ordered at 6 PM: collected tomorrow evening, back the evening after', async () => {
    const { svc, prisma } = setup('2026-12-02T18:00:00Z');
    await svc.createOrder('c1', order);
    expect(prisma.laundryOrder.create.mock.calls[0][0].data).toMatchObject({
      pickupAt: new Date('2026-12-03T17:00:00Z'),
      deliverAt: new Date('2026-12-04T17:00:00Z'),
    });
  });

  it('follows the admin cut-off (7 PM lets a 6 PM order go tonight)', async () => {
    const { svc, prisma } = setup('2026-12-02T18:00:00Z', 19);
    await svc.createOrder('c1', order);
    expect(prisma.laundryOrder.create.mock.calls[0][0].data.pickupAt).toEqual(new Date('2026-12-02T17:00:00Z'));
  });

  it("staff get an evening's run sheet with ?date", async () => {
    const { svc, prisma } = setup('2026-12-02T10:00:00Z');
    prisma.laundryOrder.findMany.mockResolvedValue([
      { id: 'a', pickupAt: new Date('2026-12-02T17:00:00Z'), deliverAt: new Date('2026-12-03T17:00:00Z') },
      { id: 'b', pickupAt: new Date('2026-12-01T17:00:00Z'), deliverAt: new Date('2026-12-02T17:00:00Z') },
    ]);
    const rows: any[] = await svc.staffOrders({ userId: 's1', role: 'LAUNDRY_STAFF' }, { date: '2026-12-02' });
    const evening = new Date('2026-12-02T17:00:00Z');
    expect(prisma.laundryOrder.findMany.mock.calls[0][0].where.OR).toEqual([{ pickupAt: evening }, { deliverAt: evening }]);
    expect(rows.map((r) => r.runSheet)).toEqual(['COLLECT', 'RETURN']);
    await expect(svc.staffOrders({ userId: 's1', role: 'ADMIN' }, { date: '2/12/2026' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('laundry settlement is hidden from customers', () => {
  it('a new order response has no commission fields', async () => {
    const { svc } = setup('2026-12-02T14:00:00Z');
    const res: any = await svc.createOrder('c1', order);
    expect(res).not.toHaveProperty('commissionAmount');
    expect(res).not.toHaveProperty('vendorEarning');
    expect(res).not.toHaveProperty('commissionRate');
  });
});
