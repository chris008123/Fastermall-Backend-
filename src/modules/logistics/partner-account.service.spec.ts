import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PartnerAccountService } from './partner-account.service';

const NOW = new Date('2026-12-03T10:00:00Z');

function setup(over: { user?: any; carrying?: number; pending?: number; owed?: number } = {}) {
  const user = over.user ?? {
    id: 's1',
    role: 'DELIVERY_PARTNER',
    fullName: 'Kofi Mensah',
    email: 'kofi@x.com',
    phone: '0241234567',
    createdAt: new Date('2026-10-01'),
    deletedAt: null,
    deletionScheduledFor: null,
    deletionRequestedAt: null,
    deletionForfeitsBalance: false,
    deliveryProfile: { id: 'p1', type: 'WALKING', payoutNumber: '0241234567', payoutNetwork: 'MTN' },
  };
  const prisma: any = {
    staffUser: { findUnique: jest.fn().mockResolvedValue(user), update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
    deliveryPartnerProfile: { update: jest.fn() },
    delivery: { count: jest.fn().mockResolvedValue(over.carrying ?? 0), findMany: jest.fn().mockResolvedValue([]) },
    payoutRequest: { count: jest.fn().mockResolvedValue(over.pending ?? 0), findMany: jest.fn().mockResolvedValue([]) },
    driverEarning: { findMany: jest.fn().mockResolvedValue([{ amount: '15.00' }]) },
    riderRating: { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 4.5 }, _count: { _all: 6 } }) },
    partnerPayout: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockReturnValue('forfeit-op') },
    partnerDocument: { findMany: jest.fn().mockResolvedValue([{ storagePath: 'p1/id.jpg' }]), deleteMany: jest.fn(), count: jest.fn().mockResolvedValue(2) },
    supportTicket: { findMany: jest.fn().mockResolvedValue([]) },
    notification: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
    partnerApplication: { findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn() },
    staffSession: { updateMany: jest.fn() },
    device: { deleteMany: jest.fn() },
    $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
  };
  const staff = { assertCurrentPassword: jest.fn() };
  const owed = over.owed ?? 0;
  const wallet = {
    balancePesewas: jest.fn().mockResolvedValue(owed),
    finalCashOut: jest.fn().mockResolvedValue(owed > 0 ? { id: 'po9', amountPesewas: owed, status: 'PENDING' } : null),
  };
  const storage = { remove: jest.fn().mockResolvedValue(undefined) };
  const config = { get: jest.fn((k: string) => (k === 'jwt.secret' ? 'test-secret' : undefined)) };
  const events = { emit: jest.fn() };
  const svc = new PartnerAccountService(prisma, staff as any, wallet as any, storage as any, config as any, events as any);
  jest.spyOn(svc as any, 'now').mockReturnValue(NOW);
  return { svc, prisma, staff, storage, events, user, wallet };
}

describe('PartnerAccountService.exportData', () => {
  it('returns the partner’s own records, with the payout number masked', async () => {
    const { svc } = setup();
    const out: any = await svc.exportData('s1');
    expect(out.account).toMatchObject({ id: 's1', fullName: 'Kofi Mensah', email: 'kofi@x.com' });
    expect(out.partnerProfile.payoutNumber).not.toBe('0241234567');
    expect(out.earnings).toHaveLength(1);
  });

  it('gives their rating as the app shows it: an average, and only from 5 ratings on', async () => {
    const { svc, prisma } = setup();
    expect(((await svc.exportData('s1')) as any).customerRating).toEqual({ average: 4.5, count: 6 });
    prisma.riderRating.aggregate.mockResolvedValue({ _avg: { rating: 1 }, _count: { _all: 1 } });
    expect(((await svc.exportData('s1')) as any).customerRating).toEqual({ average: null, count: null });
  });

  it('is for delivery partners only', async () => {
    const { svc } = setup({ user: { id: 'a1', role: 'ADMIN', deletedAt: null, deliveryProfile: null } });
    await expect(svc.exportData('a1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('partner asks to delete (48 hours)', () => {
  it('checks the password and schedules the deletion 48 hours later; admins are told', async () => {
    const { svc, prisma, staff, events } = setup();
    await svc.requestDeletion('s1', 'secret');
    expect(staff.assertCurrentPassword).toHaveBeenCalledWith('s1', 'secret');
    expect(prisma.staffUser.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { deletionRequestedAt: NOW, deletionScheduledFor: new Date('2026-12-05T10:00:00Z'), deletionForfeitsBalance: false },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled(); // nothing is deleted yet
    expect(events.emit).toHaveBeenCalledWith('partner.deletion.requested', expect.objectContaining({ staffUserId: 's1' }));
  });

  it('still owed money: it is paid out as a last cash-out, never given up', async () => {
    const { svc, prisma, wallet, events } = setup({ owed: 2550 });
    // Older apps still send acceptLoseBalance; it changes nothing.
    const out: any = await svc.requestDeletion('s1', 'secret', true);
    expect(wallet.finalCashOut).toHaveBeenCalledWith('p1');
    expect(out.finalCashOut).toMatchObject({ amountPesewas: 2550 });
    expect(out.forfeitsBalance).toBe(false);
    expect(prisma.staffUser.update.mock.calls[0][0].data).toMatchObject({ deletionForfeitsBalance: false });
    expect(events.emit).toHaveBeenCalledWith('partner.deletion.requested', expect.objectContaining({ balancePesewas: 2550 }));
  });

  it('is refused while carrying a delivery', async () => {
    const { svc, wallet } = setup({ carrying: 1 });
    const err = await svc.requestDeletion('s1', 'secret').catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'DELIVERIES_IN_PROGRESS' });
    expect(wallet.finalCashOut).not.toHaveBeenCalled();
  });

  it('is accepted with a cash-out already waiting: the deletion just waits for it', async () => {
    const { svc, prisma } = setup({ pending: 1 });
    const out: any = await svc.requestDeletion('s1', 'secret');
    expect(prisma.staffUser.update).toHaveBeenCalled();
    expect(out.waitingForCashOut).toBe(true);
  });

  it('can be cancelled within the 48 hours', async () => {
    const { svc, prisma } = setup();
    await svc.cancelDeletion('s1');
    expect(prisma.staffUser.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { deletionRequestedAt: null, deletionScheduledFor: null, deletionForfeitsBalance: false },
    });
  });

  it('when the 48 hours are up and nothing is owed, the sweep wipes the account', async () => {
    const { svc, prisma, storage } = setup();
    prisma.staffUser.findMany.mockResolvedValue([{ id: 's1' }]);
    await expect(svc.runDueDeletions(NOW)).resolves.toBe(1);
    expect(prisma.staffUser.findMany.mock.calls[0][0].where).toEqual({ deletedAt: null, deletionScheduledFor: { lte: NOW } });
    expect(prisma.partnerPayout.create).not.toHaveBeenCalled(); // nothing written off
    const wiped = prisma.staffUser.update.mock.calls.at(-1)[0].data;
    expect(wiped).toMatchObject({ fullName: 'Deleted partner', email: null, phone: null, isActive: false, deletedAt: NOW });
    expect(storage.remove).toHaveBeenCalledWith('p1/id.jpg');
  });

  it.each([
    ['carrying a delivery', { carrying: 1 }],
    ['with its last cash-out not paid yet', { pending: 1, owed: 0 }],
    ['still owed money (a cash-out failed)', { owed: 2550 }],
  ])('the sweep postpones an account %s', async (_n, over) => {
    const { svc, prisma } = setup(over);
    prisma.staffUser.findMany.mockResolvedValue([{ id: 's1' }]);
    await expect(svc.runDueDeletions(NOW)).resolves.toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('admin deletes at once (with confirmation steps)', () => {
  async function previewThenDelete(over: Parameters<typeof setup>[0] = {}, dto: Record<string, unknown> = {}) {
    const ctx = setup(over);
    const preview = await ctx.svc.adminDeletionPreview('s1', 'admin1');
    const result = await ctx.svc
      .adminDeleteNow('s1', 'admin1', {
        token: preview.confirmation.token,
        confirmName: 'Kofi Mensah',
        understood: true,
        reason: 'Left the company, asked by phone',
        password: 'admin-pass',
        ...dto,
      } as any)
      .catch((e) => e);
    return { ...ctx, preview, result };
  }

  it('previews what will happen, then deletes with name, reason and password', async () => {
    const { preview, result, staff, prisma } = await previewThenDelete();
    expect(preview.consequences).toEqual({ balanceLostPesewas: 0, documentsDeleted: 2, deliveriesKeptWithoutName: 0 });
    expect(preview.blockers).toEqual([]);
    expect(preview.confirmation.typeExactly).toBe('Kofi Mensah');
    expect(result).toEqual({ deleted: true });
    expect(staff.assertCurrentPassword).toHaveBeenCalledWith('admin1', 'admin-pass');
    expect(prisma.partnerPayout.create).not.toHaveBeenCalled();
  });

  it('will not delete a partner who is still owed money', async () => {
    const { preview, result, prisma } = await previewThenDelete({ owed: 1000 });
    expect(preview.balanceOwedPesewas).toBe(1000);
    expect(preview.blockers).toEqual(['Still owed GH₵ 10.00: pay it and record the payout first']);
    expect(result).toBeInstanceOf(ConflictException);
    expect(result.getResponse()).toMatchObject({ code: 'BALANCE_REMAINING', balancePesewas: 1000 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['a wrong name', { confirmName: 'kofi mensah' }, 'NAME_MISMATCH'],
    ['no "I understand"', { understood: false }, 'NOT_CONFIRMED'],
    ['a short reason', { reason: 'bye' }, 'REASON_REQUIRED'],
    ['a forged token', { token: '9999999999999.abc' }, 'CONFIRMATION_EXPIRED'],
  ])('refuses %s', async (_n, dto, code) => {
    const { result, prisma } = await previewThenDelete({}, dto);
    expect(result).toBeInstanceOf(BadRequestException);
    expect(result.getResponse()).toMatchObject({ code });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('an expired token is refused', async () => {
    const ctx = setup();
    const preview = await ctx.svc.adminDeletionPreview('s1', 'admin1');
    (ctx.svc as any).now.mockReturnValue(new Date(NOW.getTime() + 6 * 60 * 1000));
    const err = await ctx.svc
      .adminDeleteNow('s1', 'admin1', { token: preview.confirmation.token, confirmName: 'Kofi Mensah', understood: true, reason: 'Long enough reason', password: 'x' })
      .catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  });

  it('a token made for another admin does not work', async () => {
    const ctx = setup();
    const preview = await ctx.svc.adminDeletionPreview('s1', 'admin1');
    const err = await ctx.svc
      .adminDeleteNow('s1', 'admin2', { token: preview.confirmation.token, confirmName: 'Kofi Mensah', understood: true, reason: 'Long enough reason', password: 'x' })
      .catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  });

  it('a deleted account is not found', async () => {
    const { svc } = setup({ user: { id: 's1', deletedAt: new Date(), role: 'DELIVERY_PARTNER' } });
    await expect(svc.adminDeletionPreview('s1', 'admin1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
