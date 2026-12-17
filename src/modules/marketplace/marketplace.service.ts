import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ProductImagesService } from './product-images.service';
import { ATTRIBUTE_INCLUDE, AttributeRow, MAX_ATTRIBUTES, presentAttributes } from './product-attributes.service';
import { SettingsService } from '../settings/settings.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import {
  ListProductsQueryDto,
  ProductSort,
} from './dto/list-products-query.dto';

// The app shows the vendor's name on every product card.
// Photos in display order; imageUrl is the first one.
const PRODUCT_INCLUDE = {
  category: true,
  vendor: { select: { id: true, name: true } },
  images: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, url: true, thumbnailUrl: true, width: true, height: true, sortOrder: true },
  },
  // Designs the customer can pick when pre-ordering.
  variants: {
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, description: true, priceDelta: true, imageUrl: true, sortOrder: true },
  },
  // Sizes in display order, each with its own stock. Empty without sizes.
  sizes: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, label: true, stock: true },
  },
  // Color, Material... (options that are off are left out below).
  attributes: ATTRIBUTE_INCLUDE,
} satisfies Prisma.ProductInclude;

export const MAX_SIZES = 30;
const MAX_SIZE_LABEL = 20;

export interface SizeInput {
  /** An existing size to keep (renamed or restocked); leave out for a new one. */
  id?: string;
  label: string;
  stock: number;
}

/** A stock line: a product, and the size when the product has sizes. */
export interface StockLine {
  productId: string;
  sizeId?: string | null;
  quantity: number;
}

// Customers only see options that are on.
function presentProduct<T extends { attributes?: AttributeRow[] }>(product: T) {
  return { ...product, attributes: presentAttributes(product.attributes ?? [], { activeOnly: true }) };
}

const sizeError = (message: string, code: string) => new BadRequestException({ message, code });

// Every sort ends with id so pages never overlap or skip products that tie.
function productOrderBy(
  sort: ProductSort | undefined,
): Prisma.ProductOrderByWithRelationInput[] {
  switch (sort) {
    case 'price_asc':
      return [{ price: 'asc' }, { id: 'asc' }];
    case 'price_desc':
      return [{ price: 'desc' }, { id: 'asc' }];
    case 'rating':
      // Best rated first; unrated products go last.
      return [
        { rating: { sort: 'desc', nulls: 'last' } },
        { reviewCount: 'desc' },
        { id: 'asc' },
      ];
    case 'popular':
      // Number of order lines that included the product.
      return [{ orderItems: { _count: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }];
    case 'relevance':
    default:
      return [{ createdAt: 'desc' }, { id: 'asc' }];
  }
}

// Sending massClass (even NORMAL) counts as an admin having checked it.
function massClassStamp(dto: { massClass?: unknown }) {
  return dto.massClass !== undefined ? { massClassSetAt: new Date() } : {};
}

// The weight class sets the fee a pre-order customer pays, so an admin must
// have chosen it (now or before).
function assertWeightClassChecked(dto: { massClass?: unknown }, product?: { massClassSetAt: Date | null }) {
  if (dto.massClass !== undefined || product?.massClassSetAt) return;
  throw new BadRequestException({
    message: 'Choose the weight class (NORMAL, MEDIUM or HEAVY): it sets the fee customers pay to pre-order.',
    code: 'WEIGHT_CLASS_REQUIRED',
  });
}

@Injectable()
export class MarketplaceService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly images?: ProductImagesService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  createCategory(dto: CreateCategoryDto) {
    return this.prisma.category.create({
      data: dto,
    });
  }

  findAllCategories() {
    return this.prisma.category.findMany({
      orderBy: {
        name: 'asc',
      },
    });
  }

  async createProduct(dto: CreateProductDto) {
    // While the commitment is on, a new product must come with its weight
    // class, or it would be charged the NORMAL fee whatever it weighs.
    if (dto.massClass === undefined && this.settings && (await this.settings.getAll()).marketplaceCommitmentEnabled) {
      throw new BadRequestException({
        message: 'Choose the weight class (NORMAL, MEDIUM or HEAVY): it sets the delivery fee.',
        code: 'WEIGHT_CLASS_REQUIRED',
      });
    }
    if (dto.allowsPreOrder) assertWeightClassChecked(dto);
    return this.prisma.product.create({
      data: { ...dto, ...massClassStamp(dto), ...(dto.allowsPreOrder ? { stock: 0 } : {}) },
    });
  }

  /**
   * Products whose weight class nobody has set yet (they sit on the NORMAL
   * default). The commitment can't be switched on while any are left, so a
   * fridge is never charged the NORMAL fee by mistake.
   */
  async unclassifiedProducts() {
    const where = { massClassSetAt: null };
    const [data, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        select: { id: true, name: true, massClass: true, stock: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { data, total };
  }

  async findAllProducts(params: ListProductsQueryDto) {
    const page = Math.max(params.page ?? 1, 1);
    const pageSize = Math.min(
      Math.max(params.pageSize ?? 20, 1),
      100,
    );

    const query = params.query?.trim();

    if (
      params.minPrice !== undefined &&
      params.maxPrice !== undefined &&
      params.minPrice > params.maxPrice
    ) {
      throw new BadRequestException(
        'minPrice cannot be greater than maxPrice',
      );
    }

    const price: Prisma.DecimalFilter = {
      ...(params.minPrice !== undefined ? { gte: params.minPrice } : {}),
      ...(params.maxPrice !== undefined ? { lte: params.maxPrice } : {}),
    };

    const where: Prisma.ProductWhereInput = {
      ...(params.categoryId
        ? {
            categoryId: params.categoryId,
          }
        : {}),
      ...(Object.keys(price).length > 0 ? { price } : {}),
      ...(params.inStock ? { stock: { gt: 0 } } : {}),
      ...(params.preOrder !== undefined ? { allowsPreOrder: params.preOrder } : {}),
      ...(params.minRating !== undefined
        ? { rating: { gte: params.minRating } }
        : {}),
      ...(query
        ? {
            OR: [
              {
                name: {
                  contains: query,
                  mode: 'insensitive' as const,
                },
              },
              {
                description: {
                  contains: query,
                  mode: 'insensitive' as const,
                },
              },
            ],
          }
        : {}),
    };

    const [products, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_INCLUDE,
        orderBy: productOrderBy(params.sort),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),

      this.prisma.product.count({
        where,
      }),
    ]);

    return {
      data: products.map(presentProduct),
      page,
      pageSize,
      hasMore: page * pageSize < total,
      total,
    };
  }

  async findOneProduct(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: PRODUCT_INCLUDE,
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return presentProduct(product);
  }

  async updateProduct(id: string, dto: UpdateProductDto) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Product not found');

    // In stock or pre-order, never both: a pre-order product is made after
    // someone orders it, so it and its sizes have no stock.
    if (dto.allowsPreOrder ?? product.allowsPreOrder) {
      if (dto.allowsPreOrder) assertWeightClassChecked(dto, product);
      return this.prisma.$transaction(async (tx) => {
        await tx.productSize.updateMany({ where: { productId: id }, data: { stock: 0 } });
        return tx.product.update({ where: { id }, data: { ...dto, ...massClassStamp(dto), stock: 0 } });
      });
    }

    // With sizes, the product's stock is the total of its sizes: change the
    // sizes instead. The same number back is fine (forms send every field).
    if (dto.stock !== undefined && dto.stock !== product.stock && (await this.prisma.productSize.count({ where: { productId: id } })) > 0) {
      throw new BadRequestException({
        message: 'This product has sizes, so its stock is set per size.',
        code: 'STOCK_IS_PER_SIZE',
      });
    }

    return this.prisma.product.update({
      where: { id },
      data: { ...dto, ...massClassStamp(dto) },
    });
  }

  async deleteProduct(id: string) {
    await this.findOneProduct(id);

    // Read the photo paths first: the rows go with the product (cascade).
    const imagePaths = (await this.images?.pathsOf(id)) ?? [];

    await this.prisma.product.delete({
      where: { id },
    });
    await this.images?.removeFiles(imagePaths);

    return { deleted: true };
  }

  async getProductsByIds(ids: string[]) {
    return this.prisma.product.findMany({
      where: {
        id: {
          in: ids,
        },
      },
      include: { sizes: { select: { id: true, label: true, stock: true } }, attributes: ATTRIBUTE_INCLUDE, vendor: { select: { name: true } } },
    });
  }

  /**
   * Admin: replaces a product's sizes with `sizes`, in that order. Sizes with
   * an id are kept (renamed or restocked), new ones are added, and any left
   * out are removed (orders keep the size's name). The product's stock
   * becomes the total. An empty list turns sizes off; the product then keeps
   * its last total as its own stock.
   */
  async setSizes(productId: string, sizes: SizeInput[]) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { _count: { select: { attributes: true } } },
    });
    if (!product) throw new NotFoundException('Product not found');
    if (sizes.length && (product._count?.attributes ?? 0) >= MAX_ATTRIBUTES) {
      throw sizeError(`A product can have at most ${MAX_ATTRIBUTES} attributes, sizes included.`, 'TOO_MANY_ATTRIBUTES');
    }

    if (sizes.length > MAX_SIZES) throw sizeError(`A product can have at most ${MAX_SIZES} sizes.`, 'TOO_MANY_SIZES');
    const clean = sizes.map((s) => ({ ...s, label: s.label.trim().replace(/\s+/g, ' ').toUpperCase() }));
    const seen = new Set<string>();
    for (const s of clean) {
      if (!s.label || s.label.length > MAX_SIZE_LABEL) {
        throw sizeError(`Each size needs a name of 1 to ${MAX_SIZE_LABEL} characters.`, 'SIZE_LABEL_INVALID');
      }
      if (seen.has(s.label)) throw sizeError(`The size ${s.label} is listed twice.`, 'SIZE_DUPLICATE');
      seen.add(s.label);
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.productSize.findMany({ where: { productId }, select: { id: true } });
      const existingIds = new Set(existing.map((e) => e.id));
      for (const s of clean) {
        if (s.id && !existingIds.has(s.id)) throw new NotFoundException({ message: 'Size not found', code: 'SIZE_NOT_FOUND' });
      }

      const kept = new Set(clean.filter((s) => s.id).map((s) => s.id as string));
      const removed = [...existingIds].filter((id) => !kept.has(id));
      if (removed.length) await tx.productSize.deleteMany({ where: { productId, id: { in: removed } } });

      for (const [sortOrder, s] of clean.entries()) {
        const data = { label: s.label, stock: product.allowsPreOrder ? 0 : s.stock, sortOrder };
        if (s.id) await tx.productSize.update({ where: { id: s.id }, data });
        else await tx.productSize.create({ data: { productId, ...data } });
      }

      if (clean.length) {
        await tx.product.update({ where: { id: productId }, data: { stock: product.allowsPreOrder ? 0 : clean.reduce((n, s) => n + s.stock, 0) } });
      }

      return tx.productSize.findMany({
        where: { productId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, label: true, stock: true, sortOrder: true },
      });
    });
  }

  /**
   * Takes stock for every line or for none. Each line only succeeds if enough
   * is left at the moment of the update, so two orders racing for the last
   * unit can't both win and stock can't go negative.
   */
  async reserveStock(items: StockLine[]) {
    await this.prisma.$transaction(async (tx) => {
      for (const { productId, sizeId, quantity } of items) {
        if (sizeId) {
          // The size must have enough; the product total then goes down too.
          const fromSize = await tx.productSize.updateMany({
            where: { id: sizeId, productId, stock: { gte: quantity } },
            data: { stock: { decrement: quantity } },
          });
          if (fromSize.count !== 1) {
            throw new BadRequestException({ message: 'That size has sold out. Choose another size.', code: 'SIZE_OUT_OF_STOCK' });
          }
          await tx.product.updateMany({ where: { id: productId }, data: { stock: { decrement: quantity } } });
          continue;
        }
        const taken = await tx.product.updateMany({
          where: { id: productId, stock: { gte: quantity } },
          data: { stock: { decrement: quantity } },
        });
        if (taken.count !== 1) {
          throw new BadRequestException('Insufficient stock for one or more items');
        }
      }
    });
  }

  async releaseStock(items: StockLine[]) {
    await this.prisma.$transaction(async (tx) => {
      for (const { productId, sizeId, quantity } of items) {
        if (sizeId) {
          // A size removed in the meantime has nothing to give back to.
          const back = await tx.productSize.updateMany({
            where: { id: sizeId, product: { allowsPreOrder: false } },
            data: { stock: { increment: quantity } },
          });
          if (back.count !== 1) continue;
        }
        // Pre-order products have no stock, so one that became pre-order
        // after the order was placed gets nothing back.
        await tx.product.updateMany({ where: { id: productId, allowsPreOrder: false }, data: { stock: { increment: quantity } } });
      }
    });
  }
}
