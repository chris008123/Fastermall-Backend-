import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { StaffRole } from '@prisma/client';
import { PreOrdersService } from './preorders.service';
import { AdminPreOrdersController, PreOrdersController } from './preorders.controller';
import { CreatePreOrderDto, QuotePreOrderDto } from './dto/preorder.dto';
import { ROLES_KEY } from '../../shared/decorators/roles.decorator';

const NOW = new Date('2026-11-11T10:00:00Z');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);

function setup(request: any = null) {
  const row = request && { images: [], product: null, variant: null, ...request };
  const prisma: any = {
    product: { findUnique: jest.fn().mockResolvedValue({ id: 'shoe', allowsPreOrder: true }) },
    productVariant: {
      findFirst: jest.fn().mockResolvedValue({ id: 'black' }),
      create: jest.fn(({ data }) => Promise.resolve({ id: 'v1', ...data })),
      update: jest.fn(({ data }) => Promise.resolve({ id: 'v1', ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    preOrderRequest: {
      create: jest.fn(({ data }) => Promise.resolve({ id: 'pre1', images: [], product: null, variant: null, ...data })),
      findFirst: jest.fn().mockResolvedValue(row),
      findUnique: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue(row ? [row] : []),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    preOrderImage: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const storage = {
    uploadPrivate: jest.fn((_b: string, path: string, _body?: Buffer, _t?: string) => Promise.resolve({ path })),
    signedUrls: jest.fn((_b: string, paths: string[]) => Promise.resolve(paths.map((p) => `https://signed/${p}?token=x`))),
    removeFromBucket: jest.fn().mockResolvedValue(undefined),
  };
  const events = { emit: jest.fn() };
  const orders = {
    createPreOrderOrder: jest.fn().mockResolvedValue({ id: 'o1' }),
    cancelByCustomer: jest.fn().mockResolvedValue({ id: 'o1', status: 'CANCELLED', refund: 'NOT_PAID', deliveryFeeKept: '30' }),
    updateStatus: jest.fn().mockResolvedValue({ id: 'o1', status: 'CANCELLED' }),
    getPreOrderWindows: jest.fn().mockResolvedValue({ windows: [] }),
  };
  const settings = {
    getAll: jest.fn().mockResolvedValue({ commitmentFeeNormal: 15, commitmentFeeMedium: 30, commitmentFeeHeavy: 50, commitmentDiscountPercent: 10 }),
  };
  const svc = new PreOrdersService(prisma, storage as any, { get: () => undefined } as any, orders as any, events as any, settings as any);
  (svc as any).now = () => NOW;
  return { svc, prisma, storage, events, orders, settings };
}

describe('custom requests switched off (16 Dec 2026: pre-order products are ordered without a quote)', () => {
  const off = (request: any = null) => {
    const s = setup(request);
    s.settings.getAll.mockResolvedValue({ customPreOrdersEnabled: false } as any);
    return s;
  };

  it('a new request is refused', async () => {
    const { svc, prisma } = off();
    await expect(svc.create('c1', { productId: 'shoe', description: 'x'.repeat(12) })).rejects.toMatchObject({
      response: { code: 'CUSTOM_PREORDERS_OFF', message: 'Update the app to pre-order.' },
    });
    expect(prisma.preOrderRequest.create).not.toHaveBeenCalled();
  });

  it('a quote already sent can still be accepted, declined or cancelled', async () => {
    const quoted = { id: 'pre1', customerId: 'c1', status: 'QUOTED', quotedPrice: '450', commitmentFee: '27', description: 'x' };
    const { svc, orders } = off(quoted);
    await svc.accept('c1', 'pre1', { addressLabel: 'Pent' });
    expect(orders.createPreOrderOrder).toHaveBeenCalled();
    await expect(svc.decline('c1', 'pre1')).resolves.toBeDefined();
    await expect(svc.cancel('c1', 'pre1')).resolves.toBeDefined();
  });
});

describe('customer: making a request', () => {
  it('a design of a pre-orderable product, with specifications', async () => {
    const { svc, prisma, events } = setup();
    await svc.create('c1', {
      productId: 'shoe', variantId: 'black', quantity: 2,
      description: 'Black leather sneakers like the photo, but with a white sole',
      specifications: { Size: '42', ' Colour ': ' black ' },
    });
    expect(prisma.productVariant.findFirst.mock.calls[0][0].where).toEqual({ id: 'black', productId: 'shoe', isActive: true });
    expect(prisma.preOrderRequest.create.mock.calls[0][0].data).toMatchObject({
      customerId: 'c1', productId: 'shoe', variantId: 'black', quantity: 2, specifications: { Size: '42', Colour: 'black' },
    });
    expect(events.emit).toHaveBeenCalledWith('preorder.submitted', { requestId: 'pre1', customerId: 'c1' });
  });

  it('a fully custom request needs no product', async () => {
    const { svc, prisma } = setup();
    await svc.create('c1', { description: 'A kente-pattern laptop sleeve for a 14 inch laptop' });
    expect(prisma.product.findUnique).not.toHaveBeenCalled();
    expect(prisma.preOrderRequest.create.mock.calls[0][0].data).toMatchObject({ productId: null, variantId: null, quantity: 1 });
  });

  it('refuses a product that cannot be pre-ordered, an unknown design, or a design without its product', async () => {
    const a = setup();
    a.prisma.product.findUnique.mockResolvedValue({ id: 'shoe', allowsPreOrder: false });
    await expect(a.svc.create('c1', { productId: 'shoe', description: 'x'.repeat(12) })).rejects.toMatchObject({ response: { code: 'PREORDER_NOT_ALLOWED' } });

    const b = setup();
    b.prisma.productVariant.findFirst.mockResolvedValue(null);
    await expect(b.svc.create('c1', { productId: 'shoe', variantId: 'pink', description: 'x'.repeat(12) })).rejects.toMatchObject({ response: { code: 'INVALID_VARIANT' } });

    const c = setup();
    await expect(c.svc.create('c1', { variantId: 'black', description: 'x'.repeat(12) })).rejects.toBeInstanceOf(BadRequestException);
    c.prisma.product.findUnique.mockResolvedValue(null);
    await expect(c.svc.create('c1', { productId: 'nope', description: 'x'.repeat(12) })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('specifications must be short label -> text pairs', async () => {
    const { svc } = setup();
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, 'v']));
    for (const specifications of [many, { Size: { nested: true } }, { '': 'x' }, { Note: 'y'.repeat(201) }]) {
      await expect(svc.create('c1', { description: 'x'.repeat(12), specifications: specifications as any })).rejects.toMatchObject({
        response: { code: 'INVALID_SPECIFICATIONS' },
      });
    }
  });
});

describe('customer: reference photos (private)', () => {
  const submitted = { id: 'pre1', customerId: 'c1', status: 'SUBMITTED', _count: { images: 0 } };

  it('stores real images privately and returns short-lived links', async () => {
    const { svc, storage, prisma } = setup(submitted);
    prisma.preOrderRequest.findFirst
      .mockResolvedValueOnce(submitted)
      .mockResolvedValueOnce({ ...submitted, images: [{ id: 'i1', path: 'preorders/pre1/a.jpg', contentType: 'image/jpeg', createdAt: NOW }], product: null, variant: null });
    const out: any = await svc.addImages('c1', 'pre1', [{ buffer: JPEG, size: JPEG.length }]);
    expect(storage.uploadPrivate.mock.calls[0][0]).toBe('preorder-references');
    expect(storage.uploadPrivate.mock.calls[0][1]).toMatch(/^preorders\/pre1\/[0-9a-f-]{36}\.jpg$/);
    expect(out.images).toEqual([{ id: 'i1', contentType: 'image/jpeg', createdAt: NOW, url: 'https://signed/preorders/pre1/a.jpg?token=x' }]);
    expect(JSON.stringify(out)).not.toContain('"path"'); // the storage path is never sent
  });

  it('refuses after the quote, too many photos, non-images, or someone else’s request', async () => {
    const a = setup({ ...submitted, status: 'QUOTED' });
    await expect(a.svc.addImages('c1', 'pre1', [{ buffer: JPEG, size: 6 }])).rejects.toMatchObject({ response: { code: 'PREORDER_LOCKED' } });
    const b = setup({ ...submitted, _count: { images: 5 } });
    await expect(b.svc.addImages('c1', 'pre1', [{ buffer: JPEG, size: 6 }])).rejects.toMatchObject({ response: { code: 'TOO_MANY_IMAGES' } });
    const c = setup(submitted);
    await expect(c.svc.addImages('c1', 'pre1', [{ buffer: Buffer.from('%PDF'), size: 4 }])).rejects.toMatchObject({ response: { code: 'UNSUPPORTED_IMAGE_TYPE' } });
    const d = setup(null);
    await expect(d.svc.addImages('intruder', 'pre1', [{ buffer: JPEG, size: 6 }])).rejects.toBeInstanceOf(NotFoundException);
    for (const s of [a, b, c, d]) expect(s.storage.uploadPrivate).not.toHaveBeenCalled();
  });

  it('a photo link that cannot be signed does not hide the request', async () => {
    const { svc, storage } = setup({ id: 'pre1', customerId: 'c1', status: 'SUBMITTED', images: [{ id: 'i1', path: 'p', contentType: 'image/png', createdAt: NOW }] });
    storage.signedUrls.mockRejectedValue(new Error('storage down'));
    await expect(svc.findMine('c1', 'pre1')).resolves.toMatchObject({ images: [{ id: 'i1', url: null }] });
  });
});

describe('quote -> accept/decline -> fulfil', () => {
  it('admin quotes (or re-quotes) a price and a weight class, which fixes the fee; the customer is told', async () => {
    const { svc, prisma, events } = setup({ id: 'pre1', customerId: 'c1', status: 'SUBMITTED' });
    await svc.quote('pre1', { price: 450, massClass: 'MEDIUM', estimatedDate: '2026-11-25T00:00:00Z', note: 'Leather from Kumasi' });
    const call = prisma.preOrderRequest.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'pre1', status: { in: ['SUBMITTED', 'QUOTED'] } });
    expect(call.data).toMatchObject({ status: 'QUOTED', massClass: 'MEDIUM', estimatedDate: new Date('2026-11-25T00:00:00Z'), quotedAt: NOW, adminNote: 'Leather from Kumasi' });
    expect(String(call.data.quotedPrice)).toBe('450');
    // MEDIUM 30 less the 10% seasonal discount.
    expect(String(call.data.commitmentFee)).toBe('27');
    expect(events.emit).toHaveBeenCalledWith('preorder.quoted', expect.objectContaining({ requestId: 'pre1', customerId: 'c1', price: 450, fee: 27 }));

    await expect(svc.quote('pre1', { price: 450, estimatedDate: '2026-11-01T00:00:00Z' })).rejects.toMatchObject({ response: { code: 'INVALID_DATE' } });
  });

  it('a quote needs no date (delivery is within 3 days of paying); without a class it is NORMAL', async () => {
    const { svc, prisma } = setup({ id: 'pre1', customerId: 'c1', status: 'SUBMITTED' });
    await svc.quote('pre1', { price: 120 });
    const data = prisma.preOrderRequest.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ massClass: 'NORMAL', estimatedDate: null });
    expect(String(data.commitmentFee)).toBe('13.5');
  });

  it('accepting makes the commitment order (fee now, the quoted price on delivery)', async () => {
    const quoted = setup({ id: 'pre1', customerId: 'c1', status: 'QUOTED', quotedPrice: 450, commitmentFee: 27, massClass: 'MEDIUM', productId: 'shoe', description: 'Black sneakers' });
    await quoted.svc.accept('c1', 'pre1', { addressId: 'a1', deliveryWindowStart: '2026-11-12T10:00:00.000Z', notes: 'Call me' });
    expect(quoted.orders.createPreOrderOrder).toHaveBeenCalledWith('c1', {
      preOrderId: 'pre1', productId: 'shoe', quotedPrice: 450, fee: 27, description: 'Black sneakers',
      addressId: 'a1', addressLabel: undefined, deliveryWindowStart: '2026-11-12T10:00:00.000Z', notes: 'Call me',
    });
    expect(quoted.events.emit).toHaveBeenCalledWith('preorder.customer.decided', { requestId: 'pre1', customerId: 'c1', status: 'ACCEPTED' });

    // A quote sent before fees existed: the fee is worked out now (NORMAL).
    const old = setup({ id: 'pre1', customerId: 'c1', status: 'QUOTED', quotedPrice: 100, commitmentFee: null, massClass: null, productId: null, description: 'x' });
    await old.svc.accept('c1', 'pre1', { addressLabel: 'Hall 3, room 12' });
    expect(old.orders.createPreOrderOrder.mock.calls[0][1]).toMatchObject({ fee: 13.5, productId: null, addressLabel: 'Hall 3, room 12' });
  });

  it('the customer accepts or declines only a quoted request', async () => {
    const quoted = setup({ id: 'pre1', customerId: 'c1', status: 'QUOTED', quotedPrice: 450, commitmentFee: 27 });
    await quoted.svc.decline('c1', 'pre1', 'Too expensive');
    expect(quoted.prisma.preOrderRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'DECLINED', customerNote: 'Too expensive' });

    const notYet = setup({ id: 'pre1', customerId: 'c1', status: 'SUBMITTED' });
    await expect(notYet.svc.accept('c1', 'pre1')).rejects.toMatchObject({ response: { code: 'INVALID_PREORDER_STATUS' } });
    expect(notYet.orders.createPreOrderOrder).not.toHaveBeenCalled();
    await expect(notYet.svc.deliveryWindows('c1', 'pre1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('the customer cancels before accepting; after, through the order (the paid fee is kept)', async () => {
    await expect(setup({ id: 'pre1', customerId: 'c1', status: 'SUBMITTED' }).svc.cancel('c1', 'pre1')).resolves.toBeDefined();
    await expect(setup({ id: 'pre1', customerId: 'c1', status: 'QUOTED' }).svc.cancel('c1', 'pre1')).resolves.toBeDefined();

    const accepted = setup({ id: 'pre1', customerId: 'c1', status: 'ACCEPTED', order: { id: 'o1', status: 'CONFIRMED', createdAt: NOW } });
    await expect(accepted.svc.cancel('c1', 'pre1', 'Changed my mind')).resolves.toMatchObject({ deliveryFeeKept: '30' });
    expect(accepted.orders.cancelByCustomer).toHaveBeenCalledWith('o1', 'c1');
    expect(accepted.prisma.preOrderRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pre1', status: 'ACCEPTED' }, data: expect.objectContaining({ status: 'CANCELLED', customerNote: 'Changed my mind' }) }),
    );

    // Being made already: the order refuses, so the request stays.
    const making = setup({ id: 'pre1', customerId: 'c1', status: 'ACCEPTED', order: { id: 'o1', status: 'PREPARING', createdAt: NOW } });
    making.orders.cancelByCustomer.mockRejectedValue(new ConflictException('being prepared'));
    await expect(making.svc.cancel('c1', 'pre1')).rejects.toBeInstanceOf(ConflictException);
    expect(making.prisma.preOrderRequest.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'pre1', status: 'ACCEPTED' } }));
  });

  it('admin cancelling an accepted pre-order cancels its order (everything refunded); completion follows the order', async () => {
    const withOrder = setup({ id: 'pre1', customerId: 'c1', status: 'ACCEPTED', order: { id: 'o1', status: 'CONFIRMED', createdAt: NOW } });
    await withOrder.svc.adminSetStatus('pre1', { status: 'CANCELLED', note: 'Supplier closed' });
    expect(withOrder.orders.updateStatus).toHaveBeenCalledWith('o1', { status: 'CANCELLED' });
    await expect(withOrder.svc.adminSetStatus('pre1', { status: 'FULFILLED' })).rejects.toMatchObject({ response: { code: 'PREORDER_FOLLOWS_ORDER' } });

    const sync = setup({ id: 'pre1', customerId: 'c1', status: 'ACCEPTED' });
    await sync.svc.syncWithOrders();
    const calls = sync.prisma.preOrderRequest.updateMany.mock.calls.map((c: any[]) => c[0]);
    expect(calls).toEqual([
      { where: { status: 'ACCEPTED', order: { is: { status: 'DELIVERED' } } }, data: { status: 'FULFILLED' } },
      { where: { status: 'ACCEPTED', order: { is: { status: { in: ['CANCELLED', 'REFUNDED'] } } } }, data: { status: 'CANCELLED' } },
    ]);
  });

  it('shows the order and when its fee must be paid by', async () => {
    const createdAt = new Date('2026-11-11T10:00:00Z');
    const { svc } = setup({
      id: 'pre1', customerId: 'c1', status: 'ACCEPTED',
      order: { id: 'o1', status: 'PENDING', createdAt, deliveryWindowStart: new Date('2026-11-12T16:00:00Z'), deliveryWindowEnd: new Date('2026-11-12T18:00:00Z'), payment: { status: 'PENDING' }, balancePayment: null },
    });
    const p: any = await svc.findMine('c1', 'pre1');
    // The window starts before the 48 hours are up, so that is the deadline.
    expect(p.order).toMatchObject({ id: 'o1', paymentStatus: 'PENDING', payBy: '2026-11-12T16:00:00.000Z' });
    expect(p.order.payment).toBeUndefined();
  });

  it('admin fulfils only accepted requests, and can cancel anything not finished', async () => {
    const accepted = setup({ id: 'pre1', customerId: 'c1', status: 'ACCEPTED' });
    await accepted.svc.adminSetStatus('pre1', { status: 'FULFILLED', note: 'Pick up at the Legon shop' });
    expect(accepted.events.emit).toHaveBeenCalledWith('preorder.status.updated', expect.objectContaining({ status: 'FULFILLED' }));

    await expect(setup({ id: 'pre1', customerId: 'c1', status: 'QUOTED' }).svc.adminSetStatus('pre1', { status: 'FULFILLED' })).rejects.toBeInstanceOf(ConflictException);
    await expect(setup({ id: 'pre1', customerId: 'c1', status: 'ACCEPTED' }).svc.adminSetStatus('pre1', { status: 'CANCELLED' })).resolves.toBeDefined();
    await expect(setup({ id: 'pre1', customerId: 'c1', status: 'FULFILLED' }).svc.adminSetStatus('pre1', { status: 'CANCELLED' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('two clicks at once: only one wins (409 PREORDER_CHANGED)', async () => {
    const { svc, prisma, events } = setup({ id: 'pre1', customerId: 'c1', status: 'QUOTED' });
    prisma.preOrderRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.decline('c1', 'pre1')).rejects.toMatchObject({ response: { code: 'PREORDER_CHANGED' } });
    expect(events.emit).not.toHaveBeenCalled();
  });

  it("a customer only ever sees their own requests", async () => {
    const { svc, prisma } = setup(null);
    await expect(svc.findMine('intruder', 'pre1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.preOrderRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'pre1', customerId: 'intruder' });
  });
});

describe('product designs (variants)', () => {
  it('admins add, edit and remove designs; image links must be https', async () => {
    const { svc, prisma } = setup();
    await svc.createVariant('shoe', { name: 'Black leather', priceDelta: 50 });
    expect(prisma.productVariant.create.mock.calls[0][0].data).toMatchObject({ productId: 'shoe', name: 'Black leather', priceDelta: 50, isActive: true });
    await expect(svc.createVariant('shoe', { name: 'Red', imageUrl: 'http://x/y.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.updateVariant('v1', { isActive: false });
    await expect(svc.updateVariant('v1', {})).rejects.toBeInstanceOf(BadRequestException);
    prisma.product.findUnique.mockResolvedValue(null);
    await expect(svc.createVariant('nope', { name: 'X' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('input validation and routes', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const check = (body: unknown, metatype: any) => pipe.transform(body, { type: 'body', metatype });

  it('a request needs a real description; a quote needs a positive price (a date and class are optional)', async () => {
    await expect(check({ description: 'too short' }, CreatePreOrderDto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(check({ description: 'Black sneakers, size 42', quantity: 50 }, CreatePreOrderDto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(check({ description: 'Black sneakers, size 42', quantity: 2 }, CreatePreOrderDto)).resolves.toBeDefined();
    await expect(check({ price: 0, estimatedDate: '2026-12-01T00:00:00Z' }, QuotePreOrderDto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(check({ price: 100, estimatedDate: 'soon' }, QuotePreOrderDto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(check({ price: 100, massClass: 'GIANT' }, QuotePreOrderDto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(check({ price: 100, massClass: 'HEAVY' }, QuotePreOrderDto)).resolves.toBeDefined();
  });

  it('customer routes need login; admin routes are ADMIN only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PreOrdersController)).toBeDefined();
    expect(new Reflector().get(ROLES_KEY, PreOrdersController)).toBeUndefined();
    expect(new Reflector().get(ROLES_KEY, AdminPreOrdersController)).toEqual([StaffRole.ADMIN]);
  });
});
