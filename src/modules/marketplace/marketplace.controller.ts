import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MarketplaceService } from './marketplace.service';
import { ProductAttributesService } from './product-attributes.service';
import { SetAttributesDto } from './dto/set-attributes.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ListProductsQueryDto } from './dto/list-products-query.dto';
import { SetSizesDto } from './dto/set-sizes.dto';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { Roles } from '../../shared/decorators/roles.decorator';
import { StaffRole } from '@prisma/client';

@Controller('marketplace')
export class MarketplaceController {
  constructor(
    private readonly marketplaceService: MarketplaceService,
    private readonly attributes: ProductAttributesService,
  ) {}

  @Get('categories')
  findAllCategories() {
    return this.marketplaceService.findAllCategories();
  }

  @Get('products')
  findAllProducts(@Query() params: ListProductsQueryDto) {
    return this.marketplaceService.findAllProducts(params);
  }

  @Get('products/:id')
  findOneProduct(@Param('id') id: string) {
    return this.marketplaceService.findOneProduct(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Post('categories')
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.marketplaceService.createCategory(dto);
  }

  // Products nobody has given a weight class yet (admins).
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Get('admin/unclassified-products')
  unclassifiedProducts() {
    return this.marketplaceService.unclassifiedProducts();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Post('products')
  createProduct(@Body() dto: CreateProductDto) {
    return this.marketplaceService.createProduct(dto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Patch('products/:id')
  updateProduct(
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.marketplaceService.updateProduct(id, dto);
  }

  // The product's sizes, each with its own stock (admins). Replaces the list.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Put('products/:id/sizes')
  setSizes(@Param('id') id: string, @Body() dto: SetSizesDto) {
    return this.marketplaceService.setSizes(id, dto.sizes);
  }

  // Every choice on the product, options that are off included (admins).
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Get('products/:id/attributes')
  listAttributes(@Param('id') id: string) {
    return this.attributes.list(id);
  }

  // Color, Material... (admins). Replaces the list; [] makes it simple.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Put('products/:id/attributes')
  setAttributes(@Param('id') id: string, @Body() dto: SetAttributesDto) {
    return this.attributes.set(id, dto.attributes);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(StaffRole.ADMIN)
  @Delete('products/:id')
  deleteProduct(@Param('id') id: string) {
    return this.marketplaceService.deleteProduct(id);
  }
}
