import { WalletService } from './wallet.service';

// A partner deleting their account is paid their whole balance as one last
// cash-out: no minimum, no fee.
function setup(profile: Record<string, unknown> | null, earned = '25.50') {
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    deliveryPartnerProfile: { findUnique: jest.fn().mockResolvedValue(profile) },
    driverEarning: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: earned } }) },
    payoutRequest: {
      groupBy: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data }) => ({ id: 'po9', status: 'PENDING', createdAt: new Date(), ...data })),
    },
    partnerPayout: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }) },
  };
  const prisma: any = { $transaction: jest.fn((fn: (t: any) => unknown) => fn(tx)) };
  const cfg: any = { get: jest.fn((k: string) => (k === 'wallet.minCashOutPesewas' ? 1000 : k === 'wallet.cashOutFeePesewas' ? 100 : undefined)) };
  return { svc: new WalletService(prisma, cfg, {} as any), tx };
}

const partner = { id: 'p1', payoutNetwork: 'MTN', payoutNumber: '0241234567' };

describe('WalletService.finalCashOut', () => {
  it('cashes out the whole balance with no fee, under the lock', async () => {
    const { svc, tx } = setup(partner);
    await expect(svc.finalCashOut('p1')).resolves.toMatchObject({ amountPesewas: 2550, feePesewas: 0, status: 'PENDING' });
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.payoutRequest.create.mock.calls[0][0].data).toMatchObject({
      partnerId: 'p1',
      amountPesewas: 2550,
      feePesewas: 0,
      network: 'MTN',
      destinationNumber: '0241234567',
    });
  });

  it('ignores the minimum: GHS 3 owed is still paid', async () => {
    const { svc } = setup(partner, '3.00');
    await expect(svc.finalCashOut('p1')).resolves.toMatchObject({ amountPesewas: 300 });
  });

  it('returns null when nothing is owed', async () => {
    const { svc, tx } = setup(partner, '0');
    await expect(svc.finalCashOut('p1')).resolves.toBeNull();
    expect(tx.payoutRequest.create).not.toHaveBeenCalled();
  });

  it('needs a payout number', async () => {
    const { svc } = setup({ id: 'p1', payoutNetwork: null, payoutNumber: null });
    await expect(svc.finalCashOut('p1')).rejects.toMatchObject({ response: { code: 'NO_PAYOUT_DESTINATION' } });
  });
});
