import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentsService, upfrontAmount } from './payments.service';
import { assertBalancePaid } from '../orders/balance-gate';

// Marketplace commitment: the delivery fee is paid at checkout, the items
// by Mobile Money on delivery (a second, "balance" payment).
function setup(order: any) {
  const prisma: any = {
    payment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(({ create }) => Promise.resolve({ id: 'bal1', status: 'PENDING', reference: null, ...create })),
    },
    order: { findFirst: jest.fn().mockResolvedValue(order), findUnique: jest.fn().mockResolvedValue(order) },
    laundryOrder: { findUnique: jest.fn() },
    user: { findUnique: jest.fn().mockResolvedValue({ email: 'c@x.com' }) },
  };
  const provider = {
    name: 'test',
    initialize: jest.fn().mockResolvedValue({ authorizationUrl: 'https://pay.test/c' }),
  };
  const config = { get: jest.fn((k: string) => (k === 'payments.currency' ? 'GHS' : undefined)) };
  const svc = new PaymentsService(prisma, { emit: jest.fn() } as any, config as any, provider as any);
  return { svc, prisma, provider };
}

const commitmentOrder = (over: any = {}) => ({
  id: 'o1',
  customerId: 'u1',
  status: 'OUT_FOR_DELIVERY',
  totalAmount: '3390.00',
  amountDueOnDelivery: '3340.00',
  payment: { id: 'p1', status: 'SUCCESSFUL' },
  balancePayment: null,
  ...over,
});

const balance = (method = 'MOBILE_MONEY') => ({ orderId: 'o1', purpose: 'BALANCE', method }) as any;

describe('upfrontAmount', () => {
  it('is the total less what is due on delivery', () => {
    expect(upfrontAmount({ totalAmount: '3390.00', amountDueOnDelivery: '3340.00' })).toBe(50);
    expect(upfrontAmount({ totalAmount: '27.50' })).toBe(27.5);
    expect(upfrontAmount({ totalAmount: '0.30', amountDueOnDelivery: '0.10' })).toBe(0.2);
  });
});

describe('PaymentsService: balance paid on delivery', () => {
  it('charges the items by Mobile Money once the commitment is paid', async () => {
    const { svc, prisma, provider } = setup(commitmentOrder());
    const res = await svc.initialize('u1', balance());
    expect(prisma.payment.upsert.mock.calls[0][0]).toMatchObject({
      where: { balanceOrderId: 'o1' },
      create: { balanceOrderId: 'o1', amount: 3340, method: 'MOBILE_MONEY' },
    });
    expect(provider.initialize.mock.calls[0][0]).toMatchObject({ amount: 3340, channels: ['mobile_money'] });
    expect(res.amount).toBe(3340);
  });

  it('can be paid by card too, through Paystack', async () => {
    const { svc, provider } = setup(commitmentOrder());
    await svc.initialize('u1', balance('CARD'));
    expect(provider.initialize.mock.calls[0][0]).toMatchObject({ amount: 3340, channels: ['card'] });
  });

  it('needs the commitment (delivery fee) paid first', async () => {
    const { svc } = setup(commitmentOrder({ payment: { status: 'PENDING' } }));
    const err = await svc.initialize('u1', balance()).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'COMMITMENT_NOT_PAID' });
  });

  it('is refused when nothing is due, or the order is closed', async () => {
    await expect(setup(commitmentOrder({ amountDueOnDelivery: '0' })).svc.initialize('u1', balance())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(setup(commitmentOrder({ status: 'DELIVERED' })).svc.initialize('u1', balance())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses a second payment once the items are paid', async () => {
    const { svc } = setup(commitmentOrder({ balancePayment: { id: 'bal1', status: 'SUCCESSFUL', amount: '3340.00' } }));
    await expect(svc.initialize('u1', balance())).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('assertBalancePaid', () => {
  it('lets ordinary orders through', () => {
    expect(() => assertBalancePaid({ amountDueOnDelivery: '0' })).not.toThrow();
  });
  it('blocks handing over a commitment order until the items are paid', () => {
    const err = (() => {
      try {
        assertBalancePaid({ amountDueOnDelivery: '3340.00', balancePayment: { status: 'PENDING' } });
      } catch (e) {
        return e as any;
      }
    })();
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'BALANCE_NOT_PAID' });
    expect(() => assertBalancePaid({ amountDueOnDelivery: '3340.00', balancePayment: { status: 'SUCCESSFUL' } })).not.toThrow();
  });
});
