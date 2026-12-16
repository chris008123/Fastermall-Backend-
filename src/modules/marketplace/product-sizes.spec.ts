import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MarketplaceService } from './marketplace.service';
import { OrdersService } from '../orders/orders.service';

// Sizes (decided 9 Dec 2026): any product an admin chooses gets its own list
// of sizes (S, M, L, XL; or 40, 41, 42). Stock is counted per size and every
// size costs the product's price. A customer must pick a size, and the size
// can't be changed after ordering. The product's own `stock` is kept as the
// total of its sizes, so lists, "in stock" filters and older apps still work.

process.env.DELIVERY_CODE_ENCRYPTION_KEY = '0'.repeat(64);

// ---------------------------------------------------------------- admin

describe('MarketplaceService.setSizes (admin)', () => {
  const make = (existing: { id: string; label: string; stock: number }[] = []) => {
    const tx: any = {
      productSize: {
        findMany: jest.fn().mockResolvedValue(existing),
        create: jest.fn(async ({ data }) => ({ id: `new-${data.label}`, ...data })),
        update: jest.fn(async ({ where, data }) => ({ id: where.id, ...data })),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        aggregate: jest.fn(),
      },
      product: { update: jest.fn() },
    };
    const prisma: any = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      $transaction: jest.fn((fn: (t: any) => unknown) => fn(tx)),
    };
    const svc = new MarketplaceService(prisma);
    return { svc, prisma, tx };
  };

  it('saves the list in the order given and sets the product stock to the total', async () => {
    const { svc, tx } = make([{ id: 's1', label: 'M', stock: 1 }]);
    tx.productSize.findMany
      .mockResolvedValueOnce([{ id: 's1', label: 'M', stock: 1 }])
      .mockResolvedValueOnce([
        { id: 's1', label: 'M', stock: 3, sortOrder: 0 },
        { id: 'new-XL', label: 'XL', stock: 2, sortOrder: 1 },
      ]);

    const sizes = await svc.setSizes('p1', [
      { id: 's1', label: ' m ', stock: 3 },
      { label: 'xl', stock: 2 },
    ]);

    expect(tx.productSize.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { label: 'M', stock: 3, sortOrder: 0 } });
    expect(tx.productSize.create).toHaveBeenCalledWith({ data: { productId: 'p1', label: 'XL', stock: 2, sortOrder: 1 } });
    expect(tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { stock: 5 } });
    expect(sizes.map((s: any) => s.label)).toEqual(['M', 'XL']);
  });

  it('removes sizes left out of the list', async () => {
    const { svc, tx } = make([{ id: 's1', label: 'M', stock: 1 }, { id: 's2', label: 'L', stock: 4 }]);
    tx.productSize.findMany.mockResolvedValueOnce([{ id: 's1', label: 'M', stock: 1 }, { id: 's2', label: 'L', stock: 4 }]).mockResolvedValueOnce([]);
    await svc.setSizes('p1', [{ id: 's1', label: 'M', stock: 1 }]);
    expect(tx.productSize.deleteMany).toHaveBeenCalledWith({ where: { productId: 'p1', id: { in: ['s2'] } } });
  });

  it('an empty list turns sizes off and leaves the product stock as it is', async () => {
    const { svc, tx } = make([{ id: 's1', label: 'M', stock: 1 }]);
    tx.productSize.findMany.mockResolvedValueOnce([{ id: 's1', label: 'M', stock: 1 }]).mockResolvedValueOnce([]);
    await expect(svc.setSizes('p1', [])).resolves.toEqual([]);
    expect(tx.product.update).not.toHaveBeenCalled();
  });

  it.each([
    ['two sizes with the same name', [{ label: 'XL', stock: 1 }, { label: 'xl', stock: 2 }], 'SIZE_DUPLICATE'],
    ['an empty name', [{ label: '  ', stock: 1 }], 'SIZE_LABEL_INVALID'],
    ['a name over 20 characters', [{ label: 'x'.repeat(21), stock: 1 }], 'SIZE_LABEL_INVALID'],
    ['a size that belongs to another product', [{ id: 'other', label: 'M', stock: 1 }], 'SIZE_NOT_FOUND'],
  ])('refuses %s', async (_n, sizes, code) => {
    const { svc } = make([{ id: 's1', label: 'M', stock: 1 }]);
    await expect(svc.setSizes('p1', sizes as any)).rejects.toMatchObject({ response: { code } });
  });

  it('404s an unknown product', async () => {
    const { svc, prisma } = make();
    prisma.product.findUnique.mockResolvedValue(null);
    await expect(svc.setSizes('nope', [])).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('MarketplaceService.updateProduct with sizes', () => {
  const make = (sizeCount: number) => {
    const prisma: any = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1', stock: 5 }),
        update: jest.fn(async ({ data }) => ({ id: 'p1', ...data })),
      },
      productSize: { count: jest.fn().mockResolvedValue(sizeCount) },
    };
    return { svc: new MarketplaceService(prisma), prisma };
  };

  it('refuses a new product stock: it is the total of the sizes', async () => {
    await expect(make(2).svc.updateProduct('p1', { stock: 9 })).rejects.toMatchObject({ response: { code: 'STOCK_IS_PER_SIZE' } });
  });

  it('accepts the same number back (a form that sends every field)', async () => {
    await expect(make(2).svc.updateProduct('p1', { stock: 5, name: 'Shirt' })).resolves.toMatchObject({ name: 'Shirt' });
  });

  it('a product without sizes keeps its own stock', async () => {
    await expect(make(0).svc.updateProduct('p1', { stock: 9 })).resolves.toMatchObject({ stock: 9 });
  });
});

// ---------------------------------------------------------------- stock

describe('MarketplaceService stock with sizes', () => {
  const make = (sizeTaken = 1) => {
    const tx: any = {
      productSize: { updateMany: jest.fn().mockResolvedValue({ count: sizeTaken }) },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn() },
    };
    const prisma: any = { $transaction: jest.fn((fn: (t: any) => unknown) => fn(tx)) };
    return { svc: new MarketplaceService(prisma), tx };
  };

  it('takes stock from the size and from the product total', async () => {
    const { svc, tx } = make();
    await svc.reserveStock([{ productId: 'p1', sizeId: 's1', quantity: 2 }]);
    expect(tx.productSize.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', productId: 'p1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { stock: { decrement: 2 } } });
  });

  it('refuses when that size has too few left, even if other sizes have plenty', async () => {
    await expect(make(0).svc.reserveStock([{ productId: 'p1', sizeId: 's1', quantity: 2 }])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('gives it back to the size and the total', async () => {
    const { svc, tx } = make();
    await svc.releaseStock([{ productId: 'p1', sizeId: 's1', quantity: 2 }]);
    expect(tx.productSize.updateMany).toHaveBeenCalledWith({ where: { id: 's1', product: { allowsPreOrder: false } }, data: { stock: { increment: 2 } } });
    expect(tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', allowsPreOrder: false }, data: { stock: { increment: 2 } } });
  });
});

// ---------------------------------------------------------------- checkout

describe('OrdersService checkout with sizes', () => {
  const shirt = {
    id: 'p1', name: 'Shirt', price: 20, stock: 5, massClass: 'NORMAL',
    sizes: [{ id: 's-m', label: 'M', stock: 1 }, { id: 's-xl', label: 'XL', stock: 4 }],
  };
  const mug = { id: 'p2', name: 'Mug', price: 10, stock: 9, massClass: 'NORMAL', sizes: [] };

  const setup = () => {
    const created: any[] = [];
    const prisma: any = {
      order: {
        create: jest.fn(async ({ data }) => (created.push(data), { id: 'o1', ...data })),
        findUnique: jest.fn().mockResolvedValue({ id: 'o1' }),
        count: jest.fn().mockResolvedValue(0),
      },
      delivery: { create: jest.fn() },
    };
    const config = { get: jest.fn((k: string) => (k === 'orders.marketplaceDeliveryFee' ? 5 : undefined)) };
    const svc = new OrdersService(prisma, {} as any, {} as any, { emit: jest.fn() } as any, config as any, {} as any);
    const marketplace = {
      getProductsByIds: jest.fn().mockResolvedValue([shirt, mug]),
      reserveStock: jest.fn(),
      releaseStock: jest.fn(),
    };
    (svc as any).marketplace = marketplace;
    return { svc, created, marketplace };
  };
  const order = (items: any[]) => ({ type: 'MARKETPLACE', items } as any);

  it('saves the size on the line and takes stock from that size', async () => {
    const { svc, created, marketplace } = setup();
    await svc.createOrder('u1', order([{ productId: 'p1', sizeId: 's-xl', quantity: 2 }]));
    expect(created[0].items.create).toEqual([
      { productId: 'p1', sizeId: 's-xl', sizeLabel: 'XL', quantity: 2, unitPrice: 20 },
    ]);
    expect(marketplace.reserveStock).toHaveBeenCalledWith([{ productId: 'p1', sizeId: 's-xl', quantity: 2 }]);
  });

  it('every size costs the product price', async () => {
    const { svc, created } = setup();
    await svc.createOrder('u1', order([{ productId: 'p1', sizeId: 's-m', quantity: 1 }]));
    expect(created[0].totalAmount).toBe(25); // 20 + delivery 5
  });

  it('two sizes of the same product stay two lines; the same size twice is one', async () => {
    const { svc, created } = setup();
    await svc.createOrder('u1', order([
      { productId: 'p1', sizeId: 's-xl', quantity: 1 },
      { productId: 'p1', sizeId: 's-m', quantity: 1 },
      { productId: 'p1', sizeId: 's-xl', quantity: 2 },
    ]));
    expect(created[0].items.create.map((l: any) => [l.sizeLabel, l.quantity])).toEqual([['XL', 3], ['M', 1]]);
  });

  it('a product without sizes works as before', async () => {
    const { svc, created } = setup();
    await svc.createOrder('u1', order([{ productId: 'p2', quantity: 1 }]));
    expect(created[0].items.create[0]).toEqual({ productId: 'p2', quantity: 1, unitPrice: 10 });
  });

  it.each([
    ['no size for a product that has sizes', [{ productId: 'p1', quantity: 1 }], 'SIZE_REQUIRED'],
    ['a size of another product', [{ productId: 'p1', sizeId: 'nope', quantity: 1 }], 'SIZE_NOT_FOUND'],
    ['a size for a product without sizes', [{ productId: 'p2', sizeId: 's-m', quantity: 1 }], 'SIZE_NOT_FOUND'],
    ['more than that size has left', [{ productId: 'p1', sizeId: 's-m', quantity: 2 }], 'SIZE_OUT_OF_STOCK'],
  ])('refuses %s', async (_n, items, code) => {
    const { svc } = setup();
    await expect(svc.createOrder('u1', order(items))).rejects.toMatchObject({ response: { code } });
  });
});

describe('OrdersService cancelling puts the size back', () => {
  it('returns stock to the size and the product total', async () => {
    const tx: any = {
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      delivery: { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn() },
      productSize: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma: any = { $transaction: jest.fn((fn: (t: any) => unknown) => fn(tx)) };
    const svc = new OrdersService(prisma, {} as any, {} as any, { emit: jest.fn() } as any, { get: jest.fn() } as any, {} as any);

    await (svc as any).cancelAndRestock(
      { id: 'o1', type: 'MARKETPLACE', items: [{ productId: 'p1', sizeId: 's-xl', quantity: 2 }, { productId: 'p2', sizeId: null, quantity: 1 }] },
      ['PENDING'],
    );

    expect(tx.productSize.updateMany).toHaveBeenCalledWith({ where: { id: 's-xl', product: { allowsPreOrder: false } }, data: { stock: { increment: 2 } } });
    expect(tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', allowsPreOrder: false }, data: { stock: { increment: 2 } } });
    expect(tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p2', allowsPreOrder: false }, data: { stock: { increment: 1 } } });
  });

  it('a size an admin has since removed: nothing to put back', async () => {
    const tx: any = {
      order: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      delivery: { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn() },
      productSize: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma: any = { $transaction: jest.fn((fn: (t: any) => unknown) => fn(tx)) };
    const svc = new OrdersService(prisma, {} as any, {} as any, { emit: jest.fn() } as any, { get: jest.fn() } as any, {} as any);

    await (svc as any).cancelAndRestock({ id: 'o1', type: 'MARKETPLACE', items: [{ productId: 'p1', sizeId: 's-old', quantity: 2 }] }, ['PENDING']);

    expect(tx.product.updateMany).not.toHaveBeenCalled();
  });
});
