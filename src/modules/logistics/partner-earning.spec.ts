import { LogisticsService } from './logistics.service';

// The partner app used to show the order's delivery fee as the rider's pay.
// The rider is paid a flat amount instead (the partnerEarningPerDelivery
// setting), so every food delivery now says what it pays: `partnerEarning`.

const food = (over: Record<string, unknown>) => ({
  id: 'd1',
  status: 'PICKED_UP',
  partnerId: 'p1',
  order: { type: 'FOOD', deliveryFee: '8.00', totalAmount: '58.00' },
  statusEvents: [],
  ...over,
});

const make = (rows: Record<string, unknown>[], paid: { note: string; amount: string }[] = [], setting = 12) => {
  const prisma: any = {
    deliveryPartnerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
    delivery: {
      findMany: jest.fn().mockResolvedValue(rows),
      findUnique: jest.fn().mockResolvedValue(rows[0] ?? null),
    },
    driverEarning: { findMany: jest.fn().mockResolvedValue(paid) },
  };
  const svc = Object.create(LogisticsService.prototype) as LogisticsService;
  (svc as any).prisma = prisma;
  (svc as any).settings = { get: jest.fn().mockResolvedValue(setting) };
  return { svc, prisma };
};

describe('partnerEarning on deliveries', () => {
  it('is the admin setting for a job waiting to be taken, not the delivery fee', async () => {
    const { svc } = make([food({ status: 'ASSIGNED', partnerId: null })]);
    const [job] = (await svc.findUnassigned('DELIVERY_PARTNER')) as any[];
    expect(job.partnerEarning).toBe('12.00');
  });

  it('is the admin setting while the rider is carrying the order', async () => {
    const { svc } = make([food({})]);
    const [job] = (await svc.myDeliveries('u1', 'DELIVERY_PARTNER')) as any[];
    expect(job.partnerEarning).toBe('12.00');
  });

  it('is what was really paid once delivered, even if the setting changed since', async () => {
    const { svc, prisma } = make([food({ status: 'DELIVERED' })], [{ note: 'Delivery d1', amount: '15' }]);
    const [job] = (await svc.myDeliveries('u1', 'DELIVERY_PARTNER')) as any[];
    expect(job.partnerEarning).toBe('15.00');
    expect(prisma.driverEarning.findMany.mock.calls[0][0].where.note).toEqual({ in: ['Delivery d1'] });
  });

  it('is nothing for a failed delivery', async () => {
    const { svc } = make([food({ status: 'FAILED' })]);
    const [job] = (await svc.myDeliveries('u1', 'DELIVERY_PARTNER')) as any[];
    expect(job.partnerEarning).toBe('0.00');
  });

  it('is left out of marketplace and laundry deliveries, which admins do unpaid', async () => {
    const { svc } = make([food({ order: { type: 'MARKETPLACE' } }), food({ id: 'd2', order: null, laundryOrder: {} })]);
    const jobs = (await svc.myDeliveries('u1', 'ADMIN')) as any[];
    expect(jobs.map((j) => 'partnerEarning' in j)).toEqual([false, false]);
  });

  it('is on a single delivery too', async () => {
    const { svc } = make([food({ partner: { id: 'p1', staffUserId: 'u1' } })]);
    const job: any = await svc.findOne('d1', 'u1', 'DELIVERY_PARTNER');
    expect(job.partnerEarning).toBe('12.00');
  });
});
