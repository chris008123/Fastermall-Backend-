import { OrdersService } from './orders.service';
import { MarketplaceService } from '../marketplace/marketplace.service';

process.env.DELIVERY_CODE_ENCRYPTION_KEY = '0'.repeat(64);

// Choosing Color, Material... on an order (decided 16 Dec 2026).

const option = (id: string, label: string, isActive = true) => ({ id, label, isActive, imageId: null, image: null });
const bag = {
  id: 'bag', name: 'Leather bag', price: 200, stock: 5, massClass: 'NORMAL', allowsPreOrder: false, sizes: [],
  attributes: [
    { id: 'col', name: 'Color', options: [option('red', 'Red'), option('blue', 'Blue'), option('pink', 'Pink', false)] },
    { id: 'str', name: 'Strap', options: [option('long', 'Long'), option('short', 'Short')] },
  ],
};
const mug = { id: 'mug', name: 'Mug', price: 10, stock: 9, massClass: 'NORMAL', allowsPreOrder: false, sizes: [], attributes: [] };
const shirt = { ...mug, id: 'shirt', name: 'Shirt', sizes: [{ id: 'xl', label: 'XL', stock: 4 }] };
const madeToOrder = { ...bag, id: 'made', allowsPreOrder: true, stock: 0 };

function setup() {
  const created: any[] = [];
  const left: Record<string, number> = { bag: 5 };
  const prisma: any = {
    order: {
      create: jest.fn(async ({ data }) => (created.push(data), { id: 'o1', ...data })),
      findUnique: jest.fn().mockResolvedValue({ id: 'o1' }),
      count: jest.fn().mockResolvedValue(0),
    },
    product: {
      updateMany: jest.fn(async ({ where, data }) => {
        if (left[where.id] < (where.stock?.gte ?? 0)) return { count: 0 };
        left[where.id] -= data.stock.decrement;
        return { count: 1 };
      }),
    },
    productSize: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    delivery: { create: jest.fn() },
  };
  prisma.$transaction = jest.fn((fn: any) => fn(prisma));
  const marketplace = new MarketplaceService(prisma);
  jest.spyOn(marketplace, 'getProductsByIds').mockResolvedValue([bag, mug, shirt, madeToOrder] as any);
  const food = { getMenuItemsByIds: jest.fn().mockResolvedValue([]) };
  const svc = new OrdersService(prisma, marketplace, food as any, { emit: jest.fn() } as any, { get: jest.fn() } as any, {} as any);
  const place = (...items: any[]) => svc.createOrder('u1', { type: 'MARKETPLACE', items } as any);
  return { svc, place, lines: () => created[0].items.create as any[] };
}

const line = (optionIds: string[] | undefined, quantity = 1, productId = 'bag') => ({ productId, quantity, ...(optionIds ? { optionIds } : {}) });

describe('choices on a marketplace order', () => {
  it('the names of the chosen options are saved on the line, in the order of the product', async () => {
    const { place, lines } = setup();
    await place(line(['long', 'red']));
    expect(lines()).toEqual([
      {
        productId: 'bag', quantity: 1, unitPrice: 200,
        attributes: [
          { attributeId: 'col', name: 'Color', optionId: 'red', label: 'Red' },
          { attributeId: 'str', name: 'Strap', optionId: 'long', label: 'Long' },
        ],
      },
    ]);
  });

  it('Red and Blue are two lines; Red twice is one, whatever order the ids come in', async () => {
    const { place, lines } = setup();
    await place(line(['red', 'long']), line(['blue', 'long']), line(['long', 'red']));
    expect(lines().map((l) => [l.attributes[0].label, l.quantity])).toEqual([['Red', 2], ['Blue', 1]]);
  });

  it("two lines of one product can't take more than its stock", async () => {
    const { place } = setup();
    await expect(place(line(['red', 'long'], 3), line(['blue', 'long'], 3))).rejects.toThrow('Insufficient stock');
  });

  it.each([
    ['nothing chosen (an older app)', undefined, 'OPTION_REQUIRED', "Choose a Color for Leather bag. If you can't see the choices, update the app."],
    ['one attribute left out', ['red'], 'OPTION_REQUIRED', "Choose a Strap for Leather bag. If you can't see the choices, update the app."],
    ['an option that is off', ['pink', 'long'], 'OPTION_NOT_AVAILABLE', 'That choice for Leather bag is no longer available. Choose again.'],
    ['an option that was deleted or is not its own', ['gone', 'long'], 'OPTION_NOT_AVAILABLE', undefined],
    ['two options of one attribute', ['red', 'blue', 'long'], 'OPTION_NOT_AVAILABLE', undefined],
  ])('refuses %s', async (_n, ids, code, message) => {
    const { place } = setup();
    await expect(place(line(ids))).rejects.toMatchObject({ response: { code, ...(message ? { message } : {}) } });
  });

  it('refuses options on a product that has none', async () => {
    await expect(setup().place(line(['red'], 1, 'mug'))).rejects.toMatchObject({ response: { code: 'OPTION_NOT_AVAILABLE' } });
  });

  it('refuses a normal order for a pre-order product', async () => {
    await expect(setup().place(line(['red', 'long'], 1, 'made'))).rejects.toMatchObject({
      response: { code: 'PREORDER_ONLY', message: 'Leather bag is made to order. Pre-order it instead.' },
    });
  });

  it('refuses optionIds on food', async () => {
    const { svc } = setup();
    await expect(svc.createOrder('u1', { type: 'FOOD', items: [{ menuItemId: 'm1', quantity: 1, optionIds: ['red'] }] } as any)).rejects.toThrow(
      'Food items have no product options',
    );
  });

  it('an app that sends no optionIds still orders simple and sized products', async () => {
    const { place, lines } = setup();
    await place({ productId: 'mug', quantity: 1 }, { productId: 'shirt', sizeId: 'xl', quantity: 1 });
    expect(lines()).toEqual([
      { productId: 'mug', quantity: 1, unitPrice: 10 },
      { productId: 'shirt', sizeId: 'xl', sizeLabel: 'XL', quantity: 1, unitPrice: 10 },
    ]);
  });
});
