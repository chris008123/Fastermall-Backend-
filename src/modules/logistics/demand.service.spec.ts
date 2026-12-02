import { DemandService } from './demand.service';
import { DISPATCH_READY } from '../../shared/utils/dispatch-ready';

const withVendor = (vendorId: string) => ({ items: [{ menuItem: { vendorId } }] });

function setup() {
  const prisma: any = {
    order: { findMany: jest.fn().mockResolvedValue([withVendor('v1'), withVendor('v1'), withVendor('v2')]) },
    delivery: { findMany: jest.fn().mockResolvedValue([{ order: withVendor('v2') }, { order: withVendor('v2') }]) },
    $queryRaw: jest.fn().mockResolvedValue([{ hour: 12, orders: 56 }, { hour: 19, orders: 84 }]),
    foodVendor: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'v1', name: 'Auntie Ama', location: 'Ayeduase', imageUrl: null },
        { id: 'v2', name: 'Gɔbɛ Joint', location: 'Bomso', imageUrl: null },
      ]),
    },
  };
  const svc = new DemandService(prisma);
  jest.spyOn(svc as any, 'now').mockReturnValue(new Date('2026-12-02T19:30:00Z'));
  return { svc, prisma };
}

describe('DemandService.board', () => {
  it('ranks restaurants by waiting jobs, then recent orders, with no customer data', async () => {
    const { svc, prisma } = setup();
    const board: any = await svc.board();
    expect(board).toMatchObject({ openJobs: 2, ordersLastHour: 3 });
    expect(board.busiestVendors).toEqual([
      { vendorId: 'v2', name: 'Gɔbɛ Joint', location: 'Bomso', imageUrl: null, ordersLastHour: 1, waitingJobs: 2 },
      { vendorId: 'v1', name: 'Auntie Ama', location: 'Ayeduase', imageUrl: null, ordersLastHour: 2, waitingJobs: 0 },
    ]);
    // Only paid food orders from the last hour; only jobs riders can take.
    expect(prisma.order.findMany.mock.calls[0][0].where).toMatchObject({
      type: 'FOOD',
      createdAt: { gte: new Date('2026-12-02T18:30:00Z') },
      payment: { is: { status: 'SUCCESSFUL' } },
    });
    expect(prisma.delivery.findMany.mock.calls[0][0].where.AND).toEqual([DISPATCH_READY]);
    expect(JSON.stringify(board)).not.toMatch(/customer|address|phone/i);
  });

  it('gives all 24 hours as average orders per day over four weeks', async () => {
    const board: any = await setup().svc.board();
    expect(board.busyHours).toHaveLength(24);
    expect(board.busyHours[12]).toEqual({ hour: 12, averageOrders: 2 });
    expect(board.busyHours[19]).toEqual({ hour: 19, averageOrders: 3 });
    expect(board.busyHours[3]).toEqual({ hour: 3, averageOrders: 0 });
  });

  it('is cached for a minute', async () => {
    const { svc, prisma } = setup();
    await svc.board();
    await svc.board();
    expect(prisma.order.findMany).toHaveBeenCalledTimes(1);
  });
});
