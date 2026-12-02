import { BadRequestException } from '@nestjs/common';
// CommonJS form: this project compiles without esModuleInterop.
import sharp = require('sharp');

/** Longest side of the main picture, in pixels. Smaller pictures are not enlarged. */
export const MAIN_MAX_PX = 1600;
/** Longest side of the thumbnail used in lists and cards. */
export const THUMB_MAX_PX = 400;
const MAIN_QUALITY = 82;
const THUMB_QUALITY = 75;
// Refuse "decompression bombs": a small file that expands to a huge image.
// 40 megapixels covers any phone camera.
const MAX_INPUT_PIXELS = 40_000_000;

export interface ProcessedImage {
  buffer: Buffer;
  width: number;
  height: number;
  contentType: 'image/webp';
}

/**
 * A crop box in pixels of the picture as it is seen (after turning it the
 * right way up), e.g. what a crop screen on the phone or console reports.
 */
export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

// The picture's size once turned the right way up (EXIF orientations 5–8
// swap width and height).
async function uprightSize(input: Buffer) {
  const meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  const swap = (meta.orientation ?? 1) >= 5;
  return { width: (swap ? meta.height : meta.width) ?? 0, height: (swap ? meta.width : meta.height) ?? 0 };
}

async function assertCropFits(input: Buffer, crop: CropBox) {
  const size = await uprightSize(input);
  const ok =
    [crop.x, crop.y, crop.width, crop.height].every(Number.isInteger) &&
    crop.x >= 0 &&
    crop.y >= 0 &&
    crop.width >= 16 &&
    crop.height >= 16 &&
    crop.x + crop.width <= size.width &&
    crop.y + crop.height <= size.height;
  if (!ok) {
    throw new BadRequestException({
      message: `The crop must be whole pixels inside the ${size.width}×${size.height} picture, at least 16×16`,
      code: 'INVALID_CROP',
    });
  }
}

async function toWebp(input: Buffer, maxPx: number, quality: number, crop?: CropBox): Promise<ProcessedImage> {
  let image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    // Turn the picture the right way up using the camera's orientation tag
    // (the tag itself is then dropped with all the other metadata).
    .rotate();
  // After rotate(), so the box is in upright coordinates.
  if (crop) image = image.extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height });
  const { data, info } = await image
    .resize({ width: maxPx, height: maxPx, fit: 'inside', withoutEnlargement: true })
    // Transparent PNGs keep their transparency; WebP supports it.
    .webp({ quality, effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return { buffer: data, width: info.width, height: info.height, contentType: 'image/webp' };
}

/**
 * Turns an uploaded JPEG, PNG or WebP into a WebP no larger than 1600 px on
 * its longest side. Hidden metadata (GPS location, camera details) is removed,
 * and animated images keep only their first frame. Throws a 400 if the file
 * can't be read as an image.
 */
export async function toMainWebp(input: Buffer, crop?: CropBox): Promise<ProcessedImage> {
  if (crop) await run(() => assertCropFits(input, crop));
  return run(() => toWebp(input, MAIN_MAX_PX, MAIN_QUALITY, crop));
}

/** Like toMainWebp, plus a 400 px thumbnail for lists and product cards. */
export async function toWebpWithThumbnail(
  input: Buffer,
  crop?: CropBox,
): Promise<{ main: ProcessedImage; thumb: ProcessedImage }> {
  if (crop) await run(() => assertCropFits(input, crop));
  return run(async () => {
    const main = await toWebp(input, MAIN_MAX_PX, MAIN_QUALITY, crop);
    // Made from the already-resized picture: same result, much less work.
    const thumb = await toWebp(main.buffer, THUMB_MAX_PX, THUMB_QUALITY);
    return { main, thumb };
  });
}

/**
 * Reads an optional crop from multipart form fields (cropX, cropY,
 * cropWidth, cropHeight, all whole pixels). All four or none.
 */
export function parseCrop(fields: Record<string, unknown> | undefined): CropBox | undefined {
  const keys = ['cropX', 'cropY', 'cropWidth', 'cropHeight'] as const;
  const present = keys.filter((k) => fields?.[k] !== undefined && fields?.[k] !== '');
  if (present.length === 0) return undefined;
  const nums = keys.map((k) => Number(fields?.[k]));
  if (present.length !== 4 || !nums.every((n) => Number.isInteger(n) && n >= 0)) {
    throw new BadRequestException({
      message: 'Send all of cropX, cropY, cropWidth and cropHeight as whole pixels, or none of them',
      code: 'INVALID_CROP',
    });
  }
  const [x, y, width, height] = nums;
  return { x, y, width, height };
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    const message = (error as Error).message ?? '';
    if (/pixel limit/i.test(message)) {
      throw new BadRequestException({ message: 'The image is too large (over 40 megapixels)', code: 'IMAGE_TOO_LARGE' });
    }
    throw new BadRequestException({ message: 'The image could not be read. Try saving it again as JPEG or PNG.', code: 'INVALID_IMAGE' });
  }
}
