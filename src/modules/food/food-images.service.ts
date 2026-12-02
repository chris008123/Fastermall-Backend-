import { BadRequestException, Injectable, Logger, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../../shared/storage/storage.service';
import { CropBox, toWebpWithThumbnail } from '../../shared/images/image-processing';
import { sniffImageType, UploadedImage } from '../marketplace/product-images.service';
import { FoodService, StaffActor } from './food.service';

type Target = 'vendor' | 'menuItem';

/**
 * One photo for each food vendor (its banner or logo) and each menu item.
 * Same handling as product photos: JPEG, PNG or WebP in, checked from the
 * bytes, optionally cropped, stored as WebP (max 1600 px, metadata removed)
 * with a 400 px thumbnail in a public bucket. Uploading again replaces the
 * old photo (its files are removed). Admins manage any vendor; a VENDOR
 * account only its own.
 */
@Injectable()
export class FoodImagesService {
  private readonly logger = new Logger(FoodImagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly food: FoodService,
  ) {}

  get bucket() {
    return this.config.get<string>('foodImages.bucket') ?? 'food-images';
  }
  get maxBytes() {
    return this.config.get<number>('productImages.maxBytes') ?? 5 * 1024 * 1024;
  }

  setVendorImage(actor: StaffActor, vendorId: string, file: UploadedImage | undefined, crop?: CropBox) {
    return this.set(actor, 'vendor', vendorId, file, crop);
  }
  removeVendorImage(actor: StaffActor, vendorId: string) {
    return this.remove(actor, 'vendor', vendorId);
  }
  setMenuItemImage(actor: StaffActor, itemId: string, file: UploadedImage | undefined, crop?: CropBox) {
    return this.set(actor, 'menuItem', itemId, file, crop);
  }
  removeMenuItemImage(actor: StaffActor, itemId: string) {
    return this.remove(actor, 'menuItem', itemId);
  }

  // The row, after checking the caller may manage it.
  private async load(actor: StaffActor, target: Target, id: string) {
    if (target === 'vendor') {
      await this.food.assertCanManageVendor(actor, id);
      return this.prisma.foodVendor.findUniqueOrThrow({ where: { id } });
    }
    const item = await this.prisma.menuItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Menu item not found');
    await this.food.assertCanManageVendor(actor, item.vendorId);
    return item;
  }

  private write(target: Target, id: string, data: Record<string, string | null>) {
    return target === 'vendor'
      ? this.prisma.foodVendor.update({ where: { id }, data })
      : this.prisma.menuItem.update({ where: { id }, data });
  }

  private async set(actor: StaffActor, target: Target, id: string, file: UploadedImage | undefined, crop?: CropBox) {
    const row = await this.load(actor, target, id);
    if (!file) throw new BadRequestException({ message: 'Attach an image in the "image" field', code: 'NO_IMAGE' });
    if (file.size > this.maxBytes || file.buffer.length > this.maxBytes) {
      throw new PayloadTooLargeException({
        message: `The image is larger than ${Math.round(this.maxBytes / 1024 / 1024)} MB`,
        code: 'IMAGE_TOO_LARGE',
      });
    }
    if (!sniffImageType(file.buffer)) {
      throw new BadRequestException({ message: 'The file is not a JPEG, PNG or WebP image', code: 'UNSUPPORTED_IMAGE_TYPE' });
    }
    const { main, thumb } = await toWebpWithThumbnail(file.buffer, crop);

    const base = `${target === 'vendor' ? 'vendors' : 'menu-items'}/${id}/${randomUUID()}`;
    const path = `${base}.webp`;
    const thumbnailPath = `${base}-thumb.webp`;
    const stored: string[] = [];
    let updated;
    try {
      const { publicUrl } = await this.storage.uploadPublic(this.bucket, path, main.buffer, main.contentType);
      stored.push(path);
      const t = await this.storage.uploadPublic(this.bucket, thumbnailPath, thumb.buffer, thumb.contentType);
      stored.push(thumbnailPath);
      updated = await this.write(target, id, { imageUrl: publicUrl, imagePath: path, thumbnailUrl: t.publicUrl, thumbnailPath });
    } catch (error) {
      await this.discard(stored);
      throw error;
    }
    // The old photo's files go once the new one is saved.
    await this.discard([row.imagePath, row.thumbnailPath]);
    return updated;
  }

  private async remove(actor: StaffActor, target: Target, id: string) {
    const row = await this.load(actor, target, id);
    const updated = await this.write(target, id, { imageUrl: null, imagePath: null, thumbnailUrl: null, thumbnailPath: null });
    await this.discard([row.imagePath, row.thumbnailPath]);
    return updated;
  }

  private async discard(paths: (string | null | undefined)[]) {
    const real = paths.filter((p): p is string => !!p);
    if (real.length === 0) return;
    await this.storage
      .removeFromBucket(this.bucket, real)
      .catch((e) => this.logger.error(`Could not remove old food photos: ${(e as Error).message}`));
  }
}
