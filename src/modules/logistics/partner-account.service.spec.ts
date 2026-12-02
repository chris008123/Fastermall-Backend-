import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PartnerAccountService } from './partner-account.service';

function setup(over: { user?: any; carrying?: number; pending?: number; owed?: number } = {}) {
  const user = over.user ?? {
    id: 's1',
    role: 'DELIVERY_PARTNER',
    fullName: 'Kofi Mensah',
    email: 'kofi@x.com',
    phone: '0241234567',
    createdAt: new Date('2026-10-01'),
    deletedAt: null,
    deliveryProfile: { id: 'p1', type: 'WALKING', payoutNumber: '0241234567', payoutNetwork: 'MTN' },
  };
  const prisma: any = {
    staffUser: { findUnique: jest.fn().mockResolvedValue(user), update: jest.fn() },
    deliveryPartnerProfile: { update: jest.fn() },
    delivery: { count: jest.fn().mockResolvedValue(over.carrying ?? 0), findMany: jest.fn().mockResolvedValue([]) },
    payoutRequest: { count: jest.fn().mockResolvedValue(over.pending ?? 0), findMany: jest.fn().mockResolvedValue([]) },
    driverEarning: { findMany: jest.fn().mockResolvedValue([{ amount: '15.00' }]) },
    partnerPayout: { findMany: jest.fn().mockResolvedValue([]) },
    partnerDocument: {
      findMany: jest.fn().mockResolvedValue([{ storagePath: 'p1/id.jpg' }]),
      deleteMany: jest.fn(),
    },
    supportTicket: { findMany: jest.fn().mockResolvedValue([]) },
    notification: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
    partnerApplication: { findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn() },
    staffSession: { updateMany: jest.fn() },
    device: { deleteMany: jest.fn() },
    $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
  };
  const staff = { assertCurrentPassword: jest.fn() };
  const wallet = { balancePesewas: jest.fn().mockResolvedValue(over.owed ?? 0) };
  const storage = { remove: jest.fn().mockResolvedValue(undefined) };
  const svc = new PartnerAccountService(prisma, staff as any, wallet as any, storage as any);
  return { svc, prisma, staff, storage };
}

describe('PartnerAccountService.exportData', () => {
  it('returns the partner’s own records, with the payout number masked', async () => {
    const { svc } = setup();
    const out: any = await svc.exportData('s1');
    expect(out.account).toMatchObject({ id: 's1', fullName: 'Kofi Mensah', email: 'kofi@x.com' });
    expect(out.partnerProfile.payoutNumber).not.toBe('0241234567');
    expect(out.earnings).toHaveLength(1);
    expect(out).toHaveProperty('deliveries');
    expect(out).toHaveProperty('supportTickets');
  });

  it('is for delivery partners only', async () => {
    const { svc } = setup({ user: { id: 'a1', role: 'ADMIN', deletedAt: null, deliveryProfile: null } });
    await expect(svc.exportData('a1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('PartnerAccountService.deleteAccount', () => {
  it('checks the password, wipes personal data, ends sessions and removes document files', async () => {
    const { svc, prisma, staff, storage } = setup();
    await expect(svc.deleteAccount('s1', 'secret')).resolves.toEqual({ deleted: true });
    expect(staff.assertCurrentPassword).toHaveBeenCalledWith('s1', 'secret');
    expect(prisma.staffUser.update.mock.calls[0][0].data).toMatchObject({
      fullName: 'Deleted partner',
      email: null,
      phone: null,
      isActive: false,
      deletedAt: expect.any(Date),
    });
    expect(prisma.staffUser.update.mock.calls[0][0].data.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(prisma.deliveryPartnerProfile.update.mock.calls[0][0].data).toMatchObject({
      isAvailable: false,
      payoutNumber: null,
      vehiclePlate: null,
    });
    expect(prisma.staffSession.updateMany).toHaveBeenCalled();
    expect(prisma.device.deleteMany).toHaveBeenCalledWith({ where: { staffUserId: 's1' } });
    expect(prisma.partnerDocument.deleteMany).toHaveBeenCalledWith({ where: { partnerId: 'p1' } });
    expect(prisma.partnerApplication.updateMany.mock.calls[0][0].data).toMatchObject({ fullName: 'Deleted partner' });
    expect(storage.remove).toHaveBeenCalledWith('p1/id.jpg');
  });

  it.each([
    ['while carrying a delivery', { carrying: 1 }, 'DELIVERIES_IN_PROGRESS'],
    ['with a cash-out waiting', { pending: 1 }, 'CASH_OUT_PENDING'],
    ['while still owed money', { owed: 1500 }, 'BALANCE_REMAINING'],
  ])('is refused %s', async (_name, over, code) => {
    const { svc, prisma } = setup(over);
    const err = await svc.deleteAccount('s1', 'secret').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a wrong password stops it', async () => {
    const { svc, staff, prisma } = setup();
    staff.assertCurrentPassword.mockRejectedValue(new Error('bad password'));
    await expect(svc.deleteAccount('s1', 'nope')).rejects.toThrow('bad password');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('an already deleted account is not found', async () => {
    const { svc } = setup({ user: { id: 's1', deletedAt: new Date(), role: 'DELIVERY_PARTNER' } });
    await expect(svc.deleteAccount('s1', 'x')).rejects.toBeInstanceOf(NotFoundException);
  });
});
