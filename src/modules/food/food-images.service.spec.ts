import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import sharp = require('sharp');
import { FoodImagesService } from './food-images.service';
import { FoodService } from './food.service';

async function jpeg(width = 64, height = 48) {
  return sharp({ create: { width, height, channels: 3, background: '#c63' } }).jpeg().toBuffer();
}
const file = (buffer: Buffer) => ({ buffer, size: buffer.length, originalname: 'a.jpg', mimetype: 'image/jpeg' });

function setup(vendor: any = { id: 'v1', ownerStaffId: 'owner1', imagePath: null, thumbnailPath: null }, item: any = null) {
  const prisma: any = {
    foodVendor: {
      findUnique: jest.fn().mockResolvedValue(vendor),
      findUniqueOrThrow: jest.fn().mockResolvedValue(vendor),
      update: jest.fn(({ data }) => Promise.resolve({ ...vendor, ...data })),
    },
    menuItem: {
      findUnique: jest.fn().mockResolvedValue(item),
      update: jest.fn(({ data }) => Promise.resolve({ ...item, ...data })),
    },
    staffUser: { findUnique: jest.fn() },
  };
  const storage = {
    uploadPublic: jest.fn((bucket: string, path: string) => Promise.resolve({ path, publicUrl: `https://cdn/${bucket}/${path}` })),
    removeFromBucket: jest.fn().mockResolvedValue(undefined),
  };
  const config = { get: jest.fn() };
  const food = new FoodService(prisma);
  return { svc: new FoodImagesService(prisma, storage as any, config as any, food), prisma, storage };
}

const admin = { userId: 'a1', role: 'ADMIN' };
const owner = { userId: 'owner1', role: 'VENDOR' };
const otherVendor = { userId: 'someone', role: 'VENDOR' };

describe('FoodImagesService', () => {
  it('stores a vendor photo as WebP with a thumbnail in the food bucket', async () => {
    const { svc, storage } = setup();
    const out: any = await svc.setVendorImage(admin, 'v1', file(await jpeg()));
    expect(storage.uploadPublic).toHaveBeenCalledTimes(2);
    expect(storage.uploadPublic.mock.calls[0][0]).toBe('food-images');
    expect(storage.uploadPublic.mock.calls[0][1]).toMatch(/^vendors\/v1\/[0-9a-f-]{36}\.webp$/);
    expect(out.imageUrl).toContain('.webp');
    expect(out.thumbnailUrl).toContain('-thumb.webp');
  });

  it('the owning vendor may set it; another vendor may not', async () => {
    await expect(setup().svc.setVendorImage(owner, 'v1', file(await jpeg()))).resolves.toBeDefined();
    await expect(setup().svc.setVendorImage(otherVendor, 'v1', file(await jpeg()))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('replacing a photo removes the old files after the new one is saved', async () => {
    const { svc, storage } = setup({ id: 'v1', ownerStaffId: null, imagePath: 'vendors/v1/old.webp', thumbnailPath: 'vendors/v1/old-thumb.webp' });
    await svc.setVendorImage(admin, 'v1', file(await jpeg()));
    expect(storage.removeFromBucket).toHaveBeenCalledWith('food-images', ['vendors/v1/old.webp', 'vendors/v1/old-thumb.webp']);
  });

  it('crops a menu item photo', async () => {
    const item = { id: 'm1', vendorId: 'v1', imagePath: null, thumbnailPath: null };
    const { svc, prisma } = setup(undefined, item);
    await svc.setMenuItemImage(admin, 'm1', file(await jpeg(200, 100)), { x: 50, y: 0, width: 100, height: 100 });
    const data = prisma.menuItem.update.mock.calls[0][0].data;
    expect(data.imagePath).toMatch(/^menu-items\/m1\//);
  });

  it('refuses a missing file, a non-image and an unknown menu item', async () => {
    const { svc } = setup();
    await expect(svc.setVendorImage(admin, 'v1', undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.setVendorImage(admin, 'v1', file(Buffer.from('%PDF-1.7')))).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup(undefined, null).svc.setMenuItemImage(admin, 'nope', file(await jpeg()))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removing clears the fields and the files', async () => {
    const { svc, prisma, storage } = setup({ id: 'v1', ownerStaffId: null, imagePath: 'vendors/v1/a.webp', thumbnailPath: null });
    await svc.removeVendorImage(admin, 'v1');
    expect(prisma.foodVendor.update.mock.calls[0][0].data).toEqual({ imageUrl: null, imagePath: null, thumbnailUrl: null, thumbnailPath: null });
    expect(storage.removeFromBucket).toHaveBeenCalledWith('food-images', ['vendors/v1/a.webp']);
  });
});
