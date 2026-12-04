import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { WalletService } from './wallet.service';
import { CreatePayoutDto } from '../admin/dto/create-payout.dto';

// Marking a cash-out PAID needs the transfer reference, and cash-outs above
// the limit (default GHS 200) need a second admin's approval first.
function setup(payout: Record<string, unknown> | null, limitPesewas?: number) {
  const prisma: any = {
    payoutRequest: {
      findUnique: jest.fn().mockResolvedValue(payout),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        ...payout,
        status: 'PAID',
        approvedAt: new Date(),
        partner: { staffUserId: 's1' },
      }),
    },
  };
  const cfg: any = {
    get: jest.fn((k: string) => (k === 'wallet.secondApprovalAbovePesewas' ? limitPesewas : undefined)),
  };
  const events = { emit: jest.fn() };
  return { svc: new WalletService(prisma, cfg, {} as any, events as any), prisma, events };
}

const small = { id: 'po1', status: 'PENDING', amountPesewas: 5000, approvedById: null };
const large = { id: 'po2', status: 'PENDING', amountPesewas: 50000, approvedById: null };

describe('Cash-out: transfer reference', () => {
  it('refuses PAID without a transaction id, and changes nothing', async () => {
    const { svc, prisma } = setup(small);
    for (const ref of [undefined, '', '   ']) {
      await expect(svc.adminSetPayoutStatus('po1', 'PAID', undefined, 'a1', ref)).rejects.toMatchObject({
        response: { code: 'TRANSFER_REFERENCE_REQUIRED' },
      });
    }
    expect(prisma.payoutRequest.updateMany).not.toHaveBeenCalled();
  });

  it('does not need one to mark a cash-out FAILED', async () => {
    const { svc, prisma } = setup(small);
    await svc.adminSetPayoutStatus('po1', 'FAILED', 'Wrong number', 'a1');
    expect(prisma.payoutRequest.updateMany.mock.calls[0][0].data).toEqual({ status: 'FAILED', failureReason: 'Wrong number' });
  });

  it('pays a small cash-out straight away with the reference', async () => {
    const { svc, prisma } = setup(small);
    await svc.adminSetPayoutStatus('po1', 'PAID', undefined, 'a1', 'MP123');
    expect(prisma.payoutRequest.updateMany.mock.calls[0][0].data).toMatchObject({ transferReference: 'MP123', paidById: 'a1' });
  });
});

describe('Cash-out: second approval above the limit', () => {
  it('refuses to pay a large cash-out nobody approved', async () => {
    const { svc, prisma } = setup(large);
    await expect(svc.adminSetPayoutStatus('po2', 'PAID', undefined, 'a1', 'MP1')).rejects.toMatchObject({
      response: { code: 'SECOND_APPROVAL_REQUIRED' },
    });
    expect(prisma.payoutRequest.updateMany).not.toHaveBeenCalled();
  });

  it('refuses when the approver tries to mark it paid too', async () => {
    const { svc } = setup({ ...large, approvedById: 'a1' });
    await expect(svc.adminSetPayoutStatus('po2', 'PAID', undefined, 'a1', 'MP1')).rejects.toMatchObject({
      response: { code: 'SAME_ADMIN_APPROVAL' },
    });
  });

  it('pays once a different admin approved it', async () => {
    const { svc, prisma } = setup({ ...large, approvedById: 'a2' });
    await svc.adminSetPayoutStatus('po2', 'PAID', undefined, 'a1', 'MP1');
    expect(prisma.payoutRequest.updateMany).toHaveBeenCalled();
  });

  it('approve: records the approver once', async () => {
    const { svc, prisma } = setup(large);
    await expect(svc.adminApprovePayout('po2', 'a2')).resolves.toMatchObject({ approvedById: 'a2', needsSecondApproval: true });
    expect(prisma.payoutRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'po2', status: 'PENDING', approvedById: null },
      data: { approvedById: 'a2', approvedAt: expect.any(Date) },
    });
    prisma.payoutRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.adminApprovePayout('po2', 'a3')).rejects.toMatchObject({ response: { code: 'PAYOUT_ALREADY_APPROVED' } });
  });

  it('approve: refuses small, processed and unknown cash-outs', async () => {
    await expect(setup(small).svc.adminApprovePayout('po1', 'a2')).rejects.toMatchObject({ response: { code: 'APPROVAL_NOT_NEEDED' } });
    await expect(setup({ ...large, status: 'PAID' }).svc.adminApprovePayout('po2', 'a2')).rejects.toMatchObject({
      response: { code: 'PAYOUT_ALREADY_PROCESSED' },
    });
    await expect(setup(null).svc.adminApprovePayout('x', 'a2')).rejects.toThrow('Cash-out not found');
  });

  it('can be turned off with a limit of 0, or moved', async () => {
    const off = setup(large, 0);
    await off.svc.adminSetPayoutStatus('po2', 'PAID', undefined, 'a1', 'MP1');
    expect(off.prisma.payoutRequest.updateMany).toHaveBeenCalled();
    await expect(setup(small, 1000).svc.adminSetPayoutStatus('po1', 'PAID', undefined, 'a1', 'MP1')).rejects.toMatchObject({
      response: { code: 'SECOND_APPROVAL_REQUIRED' },
    });
  });
});

describe('Manual payouts need a reference unless paid in cash', () => {
  const check = (body: Record<string, unknown>) => validate(plainToInstance(CreatePayoutDto, body));

  it('requires the reference for mobile money (the default) and bank', async () => {
    expect((await check({ amount: 50 })).map((e) => e.property)).toContain('reference');
    expect((await check({ amount: 50, method: 'BANK' })).map((e) => e.property)).toContain('reference');
    expect(await check({ amount: 50, reference: 'MP1' })).toHaveLength(0);
  });

  it('does not require one for cash', async () => {
    expect(await check({ amount: 50, method: 'CASH' })).toHaveLength(0);
  });
});
