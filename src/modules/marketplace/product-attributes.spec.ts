import { NotFoundException } from '@nestjs/common';
import { MarketplaceService } from './marketplace.service';
import { ProductAttributesService } from './product-attributes.service';

// Attributes (decided 16 Dec 2026): an admin gives a product any choices
// (Color, Material...), each with its own options. Every option costs the
// product's price. Sizes stay separate: they are the only ones with stock.

type Row = { id: string; name: string; options: { id: string; label: string }[] };

/** An in-memory stand-in for the tables the service touches. */
function setup(existing: Row[] = [], opts: { sizes?: number; imageIds?: string[] } = {}) {
  let next = 1;
  const attributes: any[] = existing.map((a, i) => ({ id: a.id, productId: 'p1', name: a.name, sortOrder: i }));
  const options: any[] = existing.flatMap((a) =>
    a.options.map((o, i) => ({ id: o.id, attributeId: a.id, label: o.label, isActive: true, imageId: null, sortOrder: i })),
  );
  const images = (opts.imageIds ?? []).map((id) => ({ id, url: `https://img/${id}.jpg` }));
  const bySort = (a: any, b: any) => a.sortOrder - b.sortOrder;
  const table = (rows: any[], prefix: string) => ({
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `${prefix}${next++}`, ...data };
      rows.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data)),
    deleteMany: jest.fn(async ({ where }: any) => {
      for (const id of where.id.in) rows.splice(rows.findIndex((r) => r.id === id), 1);
    }),
  });
  const db: any = {
    product: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id === 'p1' ? { id: 'p1', images: images.map(({ id }) => ({ id })), _count: { sizes: opts.sizes ?? 0 } } : null,
      ),
    },
    productAttribute: {
      ...table(attributes, 'a-new-'),
      findMany: jest.fn(async () =>
        [...attributes].sort(bySort).map((a) => ({
          ...a,
          options: options
            .filter((o) => o.attributeId === a.id)
            .sort(bySort)
            .map((o) => ({ ...o, image: images.find((i) => i.id === o.imageId) ?? null })),
        })),
      ),
    },
    productAttributeOption: table(options, 'o-new-'),
  };
  db.$transaction = jest.fn((fn: any) => fn(db));
  return new ProductAttributesService(db);
}

const color = (...labels: string[]) => ({ name: 'Color', options: labels.map((label) => ({ label })) });

describe('ProductAttributesService.set (admin)', () => {
  it('keeps options sent with an id, adds new ones, removes the rest, in order', async () => {
    const svc = setup([
      { id: 'a1', name: 'Color', options: [{ id: 'red', label: 'Red' }, { id: 'black', label: 'Black' }] },
      { id: 'a2', name: 'Material', options: [{ id: 'lea', label: 'Leather' }] },
    ]);
    const out = await svc.set('p1', [
      { name: 'Strap', options: [{ label: 'Long' }] },
      { id: 'a1', name: 'Colour', options: [{ label: 'Blue' }, { id: 'red', label: 'Dark red', isActive: false }] },
    ]);
    expect(out.map((a) => a.name)).toEqual(['Strap', 'Colour']);
    expect(out[1].id).toBe('a1');
    expect(out[1].options.map((o) => [o.label, o.isActive])).toEqual([['Blue', true], ['Dark red', false]]);
    expect(out[1].options[1].id).toBe('red');
  });

  it('trims names and keeps their case', async () => {
    const out = await setup().set('p1', [{ name: ' Main  color ', options: [{ label: '  Dark  brown ' }] }]);
    expect(out[0].name).toBe('Main color');
    expect(out[0].options[0].label).toBe('Dark brown');
  });

  it("an option can show one of the product's photos", async () => {
    const out = await setup([], { imageIds: ['i1'] }).set('p1', [{ name: 'Color', options: [{ label: 'Red', imageId: 'i1' }] }]);
    expect(out[0].options[0]).toMatchObject({ imageId: 'i1', imageUrl: 'https://img/i1.jpg' });
  });

  it('an empty list makes the product simple', async () => {
    await expect(setup([{ id: 'a1', name: 'Color', options: [{ id: 'red', label: 'Red' }] }]).set('p1', [])).resolves.toEqual([]);
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `A${i}`, options: [{ label: 'x' }] }));
  it.each([
    ['6 attributes', many(6), {}, 'TOO_MANY_ATTRIBUTES'],
    ['5 attributes plus sizes', many(5), { sizes: 2 }, 'TOO_MANY_ATTRIBUTES'],
    ['31 options', [color(...Array.from({ length: 31 }, (_, i) => `c${i}`))], {}, 'TOO_MANY_OPTIONS'],
    ['an empty attribute name', [{ name: ' ', options: [{ label: 'x' }] }], {}, 'ATTRIBUTE_NAME_INVALID'],
    ['a 31-character option', [color('x'.repeat(31))], {}, 'ATTRIBUTE_NAME_INVALID'],
    ['a repeated attribute', [color('Red'), { name: 'color', options: [{ label: 'x' }] }], {}, 'ATTRIBUTE_DUPLICATE'],
    ['a repeated option', [color('Red', 'red')], {}, 'ATTRIBUTE_DUPLICATE'],
    ['no options', [color()], {}, 'ATTRIBUTE_NEEDS_OPTION'],
    ['every option off', [{ name: 'Color', options: [{ label: 'Red', isActive: false }] }], {}, 'ATTRIBUTE_NEEDS_OPTION'],
    ['an attribute named size', [{ name: 'SIZE', options: [{ label: 'M' }] }], {}, 'ATTRIBUTE_NAME_RESERVED'],
    ["another product's photo", [{ name: 'Color', options: [{ label: 'Red', imageId: 'other' }] }], { imageIds: ['i1'] }, 'IMAGE_NOT_FOUND'],
    ["another product's attribute", [{ ...color('Red'), id: 'other' }], {}, 'ATTRIBUTE_NOT_FOUND'],
    ['an option of nothing here', [{ name: 'Color', options: [{ id: 'other', label: 'Red' }] }], {}, 'ATTRIBUTE_NOT_FOUND'],
  ])('refuses %s', async (_n, input, opts, code) => {
    await expect(setup([], opts).set('p1', input as any)).rejects.toMatchObject({ response: { code } });
  });

  it('404s an unknown product', async () => {
    await expect(setup().set('nope', [])).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('sizes and attributes share the limit of 5', () => {
  it('sizes are refused on a product with 5 attributes', async () => {
    const prisma: any = { product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', _count: { attributes: 5 } }) } };
    await expect(new MarketplaceService(prisma).setSizes('p1', [{ label: 'M', stock: 1 }])).rejects.toMatchObject({
      response: { code: 'TOO_MANY_ATTRIBUTES' },
    });
  });
});

describe('what customers see', () => {
  const row = {
    id: 'p1',
    attributes: [
      {
        id: 'a1',
        name: 'Color',
        options: [
          { id: 'red', label: 'Red', isActive: false, imageId: null, image: null },
          { id: 'blue', label: 'Blue', isActive: true, imageId: 'i1', image: { url: 'https://img/i1.jpg' } },
        ],
      },
    ],
  };
  const shown = [{ id: 'a1', name: 'Color', options: [{ id: 'blue', label: 'Blue', isActive: true, imageId: 'i1', imageUrl: 'https://img/i1.jpg' }] }];

  it('one product leaves out options that are off', async () => {
    const prisma: any = { product: { findUnique: jest.fn().mockResolvedValue(row) } };
    expect(((await new MarketplaceService(prisma).findOneProduct('p1')) as any).attributes).toEqual(shown);
  });

  it('so does the list', async () => {
    const prisma: any = { product: { findMany: jest.fn().mockResolvedValue([row]), count: jest.fn().mockResolvedValue(1) } };
    const out: any = await new MarketplaceService(prisma).findAllProducts({} as any);
    expect(out.data[0].attributes).toEqual(shown);
  });
});
