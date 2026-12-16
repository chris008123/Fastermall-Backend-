import { MarketplaceService } from './marketplace.service';
import { OrdersService } from '../orders/orders.service';

// A product is in stock or pre-order, never both (decided 16 Dec 2026).
// allowsPreOrder means it is made after someone orders it, so it has no stock.

function setup(product: any = { id: 'p1', stock: 5, allowsPreOrder: false, massClassSetAt: new Date() }, sizes: any[] = []) {
  const db: any = {
    product: {
      findUnique: jest.fn(async () => product),
      create: jest.fn(async ({ data }: any) => ({ id: 'new', ...data })),
      update: jest.fn(async ({ data }: any) => Object.assign(product, data)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.allowsPreOrder !== undefined && where.allowsPreOrder !== product.allowsPreOrder) return { count: 0 };
        if (data.stock.increment) product.stock += data.stock.increment;
        return { count: 1 };
      }),
    },
    productSize: {
      count: jest.fn(async () => sizes.length),
      findMany: jest.fn(async () => sizes),
      create: jest.fn(async ({ data }: any) => sizes.push({ id: 'new', ...data })),
      update: jest.fn(async ({ where, data }: any) => Object.assign(sizes.find((s) => s.id === where.id), data)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const wantsInStock = where.product?.allowsPreOrder;
        if (wantsInStock !== undefined && wantsInStock !== product.allowsPreOrder) return { count: 0 };
        const hit = sizes.filter((s) => (where.id ? s.id === where.id : true));
        for (const s of hit) s.stock = data.stock.increment ? s.stock + data.stock.increment : data.stock;
        return { count: hit.length };
      }),
    },
  };
  db.$transaction = jest.fn((fn: any) => fn(db));
  return { svc: new MarketplaceService(db), db, product, sizes };
}

describe('pre-order products have no stock', () => {
  it('creating one saves stock 0 whatever was sent', async () => {
    const { svc } = setup();
    const made: any = await svc.createProduct({ name: 'Bag', price: 200, stock: 9, allowsPreOrder: true, massClass: 'NORMAL' });
    expect(made.stock).toBe(0);
  });

  it("switching a product to pre-order empties its stock and its sizes'", async () => {
    const { svc, product, sizes } = setup(undefined, [{ id: 'm', stock: 2 }, { id: 'xl', stock: 3 }]);
    await svc.updateProduct('p1', { allowsPreOrder: true });
    expect(product).toMatchObject({ allowsPreOrder: true, stock: 0 });
    expect(sizes.map((s) => s.stock)).toEqual([0, 0]);
  });

  it('editing one later ignores a stock that is sent', async () => {
    const { svc, product } = setup({ id: 'p1', stock: 0, allowsPreOrder: true, massClassSetAt: new Date() });
    await svc.updateProduct('p1', { name: 'Bag', stock: 7 });
    expect(product.stock).toBe(0);
  });

  it('its sizes are saved with stock 0', async () => {
    const { svc, db, product, sizes } = setup({ id: 'p1', stock: 0, allowsPreOrder: true });
    await svc.setSizes('p1', [{ label: 'M', stock: 4 }]);
    expect(sizes[0].stock).toBe(0);
    expect(product.stock).toBe(0);
    expect(db.productSize.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the stock sent', { allowsPreOrder: false, stock: 4 }, 4],
    ['0 when none is sent', { allowsPreOrder: false }, 0],
  ])('switching back to in stock uses %s', async (_n, dto, stock) => {
    const { svc, product } = setup({ id: 'p1', stock: 0, allowsPreOrder: true, massClassSetAt: new Date() });
    await svc.updateProduct('p1', dto);
    expect(product).toMatchObject({ allowsPreOrder: false, stock });
  });
});

describe('a pre-order product needs a confirmed weight class (it sets the fee)', () => {
  const refused = { response: { code: 'WEIGHT_CLASS_REQUIRED' } };

  it('when it is created', async () => {
    await expect(setup().svc.createProduct({ name: 'Bag', price: 200, allowsPreOrder: true })).rejects.toMatchObject(refused);
  });

  it('when a product is switched', async () => {
    const unchecked = { id: 'p1', stock: 5, allowsPreOrder: false, massClassSetAt: null };
    await expect(setup(unchecked).svc.updateProduct('p1', { allowsPreOrder: true })).rejects.toMatchObject(refused);
    await expect(setup({ ...unchecked }).svc.updateProduct('p1', { allowsPreOrder: true, massClass: 'HEAVY' })).resolves.toBeDefined();
  });
});

describe('stock given back after the product became pre-order', () => {
  const preOrder = () => setup({ id: 'p1', stock: 0, allowsPreOrder: true }, [{ id: 'm', stock: 0 }]);

  it('releaseStock keeps it at 0', async () => {
    const { svc, product, sizes } = preOrder();
    await svc.releaseStock([{ productId: 'p1', quantity: 2 }, { productId: 'p1', sizeId: 'm', quantity: 1 }]);
    expect([product.stock, sizes[0].stock]).toEqual([0, 0]);
  });

  it('so does cancelling an order placed while it was in stock', async () => {
    const { db, product, sizes } = preOrder();
    db.order = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
    db.delivery = { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn() };
    const orders: any = new OrdersService(db, {} as any, {} as any, { emit: jest.fn() } as any, { get: jest.fn() } as any, {} as any);
    const items = [{ productId: 'p1', quantity: 2 }, { productId: 'p1', sizeId: 'm', sizeLabel: 'M', quantity: 1 }];
    await expect(orders.cancelAndRestock({ id: 'o1', type: 'MARKETPLACE', items }, ['PENDING'])).resolves.toBe(true);
    expect([product.stock, sizes[0].stock]).toEqual([0, 0]);
  });
});
