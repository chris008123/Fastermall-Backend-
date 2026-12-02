import { Body, Controller, Delete, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { StaffRole } from '@prisma/client';
import { FoodImagesService } from './food-images.service';
import { UploadedImage } from '../marketplace/product-images.service';
import { parseCrop } from '../../shared/images/image-processing';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { Roles } from '../../shared/decorators/roles.decorator';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';

// Same limit as product photos (PRODUCT_IMAGE_MAX_BYTES, default 5 MB).
const MAX_BYTES = parseInt(process.env.PRODUCT_IMAGE_MAX_BYTES || String(5 * 1024 * 1024), 10);
const single = () => FileInterceptor('image', { limits: { fileSize: MAX_BYTES, files: 1 } });

/**
 * Photos for food vendors and menu items: multipart/form-data with one file
 * in the "image" field, and optional cropX, cropY, cropWidth, cropHeight
 * (whole pixels of the picture as seen). Uploading again replaces the photo.
 * Admins, or the VENDOR account that owns the vendor.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN, StaffRole.VENDOR)
@Controller('food')
export class FoodImagesController {
  constructor(private readonly images: FoodImagesService) {}

  @Post('vendors/:id/image')
  @UseInterceptors(single())
  setVendorImage(
    @CurrentUser() user: { userId: string; role: string },
    @Param('id') id: string,
    @UploadedFile() file: UploadedImage | undefined,
    @Body() fields: Record<string, string>,
  ) {
    return this.images.setVendorImage(user, id, file, parseCrop(fields));
  }

  @Delete('vendors/:id/image')
  removeVendorImage(@CurrentUser() user: { userId: string; role: string }, @Param('id') id: string) {
    return this.images.removeVendorImage(user, id);
  }

  @Post('menu-items/:id/image')
  @UseInterceptors(single())
  setMenuItemImage(
    @CurrentUser() user: { userId: string; role: string },
    @Param('id') id: string,
    @UploadedFile() file: UploadedImage | undefined,
    @Body() fields: Record<string, string>,
  ) {
    return this.images.setMenuItemImage(user, id, file, parseCrop(fields));
  }

  @Delete('menu-items/:id/image')
  removeMenuItemImage(@CurrentUser() user: { userId: string; role: string }, @Param('id') id: string) {
    return this.images.removeMenuItemImage(user, id);
  }
}
