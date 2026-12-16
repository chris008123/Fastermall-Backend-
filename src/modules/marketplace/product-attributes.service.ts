import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/** Attributes on one product, sizes counting as one. */
export const MAX_ATTRIBUTES = 5;
export const MAX_OPTIONS = 30;
const MAX_NAME = 30;

export interface AttributeInput {
  /** An existing attribute to keep (renamed or reordered); leave out for a new one. */
  id?: string;
  name: string;
  options: { id?: string; label: string; imageId?: string | null; isActive?: boolean }[];
}

export interface AttributeView {
  id: string;
  name: string;
  options: { id: string; label: string; isActive: boolean; imageId: string | null; imageUrl: string | null }[];
}

const IN_ORDER = [{ sortOrder: 'asc' }, { createdAt: 'asc' }] satisfies Prisma.ProductAttributeOrderByWithRelationInput[];

export const ATTRIBUTE_INCLUDE = {
  orderBy: IN_ORDER,
  select: {
    id: true,
    name: true,
    options: {
      orderBy: IN_ORDER,
      select: { id: true, label: true, isActive: true, imageId: true, image: { select: { url: true } } },
    },
  },
} satisfies Prisma.Product$attributesArgs;

export type AttributeRow = Prisma.ProductAttributeGetPayload<{ select: typeof ATTRIBUTE_INCLUDE.select }>;

export function presentAttributes(rows: AttributeRow[], { activeOnly = false } = {}): AttributeView[] {
  return rows.map(({ id, name, options }) => ({
    id,
    name,
    options: options
      .filter((o) => o.isActive || !activeOnly)
      .map((o) => ({ id: o.id, label: o.label, isActive: o.isActive, imageId: o.imageId, imageUrl: o.image?.url ?? null })),
  }));
}

/** What the customer chose, with the names as they were when ordering. */
export interface ChosenAttribute {
  attributeId: string;
  name: string;
  optionId: string;
  label: string;
}

/**
 * Checks the customer's choices: exactly one option that is on from every
 * attribute of the product, and nothing else. Empty for a simple product.
 */
export function resolveChoices(product: { name: string; attributes?: AttributeRow[] }, optionIds: string[] = []): ChosenAttribute[] {
  const unavailable = () => refuse(`That choice for ${product.name} is no longer available. Choose again.`, 'OPTION_NOT_AVAILABLE');
  const wanted = new Set(optionIds);
  const chosen = (product.attributes ?? []).flatMap((a) => {
    const picked = a.options.filter((o) => wanted.has(o.id));
    if (picked.length > 1 || picked.some((o) => !o.isActive)) throw unavailable();
    return picked.map((o) => ({ attributeId: a.id, name: a.name, optionId: o.id, label: o.label }));
  });
  if (chosen.length !== wanted.size) throw unavailable();
  const missing = (product.attributes ?? []).find((a) => !chosen.some((c) => c.attributeId === a.id));
  if (missing) {
    throw refuse(`Choose a ${missing.name} for ${product.name}. If you can't see the choices, update the app.`, 'OPTION_REQUIRED');
  }
  return chosen;
}

const refuse = (message: string, code: string) => new BadRequestException({ message, code });

function cleanName(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > MAX_NAME) {
    throw refuse(`Each attribute and option needs a name of 1 to ${MAX_NAME} characters.`, 'ATTRIBUTE_NAME_INVALID');
  }
  return name;
}

function assertNoRepeats(names: string[]) {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) throw refuse(`${name} is listed twice.`, 'ATTRIBUTE_DUPLICATE');
    seen.add(key);
  }
}

/**
 * A product's choices besides its size: Color, Material, anything an admin
 * adds (decided 16 Dec 2026). They have no stock and no price of their own.
 */
@Injectable()
export class ProductAttributesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every attribute and option, the ones that are off included. */
  async list(productId: string): Promise<AttributeView[]> {
    return presentAttributes(await this.rows(this.prisma, productId));
  }

  /**
   * Replaces the product's attributes, in that order. Those sent with an id
   * are kept, new ones are added and any left out are removed (orders keep
   * the names). An empty list makes it a simple product.
   */
  async set(productId: string, input: AttributeInput[]): Promise<AttributeView[]> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { images: { select: { id: true } }, _count: { select: { sizes: true } } },
    });
    if (!product) throw new NotFoundException('Product not found');

    const wanted = this.check(input, product._count.sizes > 0, new Set(product.images.map((i) => i.id)));

    return this.prisma.$transaction(async (tx) => {
      const current = new Map((await this.rows(tx, productId)).map((a) => [a.id, new Set(a.options.map((o) => o.id))]));
      for (const a of wanted) {
        const known = a.id ? current.get(a.id) : new Set<string>();
        if (!known || a.options.some((o) => o.id && !known.has(o.id))) {
          throw new NotFoundException({ message: 'That attribute or option is not on this product. Reload and try again.', code: 'ATTRIBUTE_NOT_FOUND' });
        }
      }

      const keptAttributes = new Set(wanted.map((a) => a.id));
      const gone = [...current.keys()].filter((id) => !keptAttributes.has(id));
      if (gone.length) await tx.productAttribute.deleteMany({ where: { id: { in: gone } } });

      for (const [sortOrder, a] of wanted.entries()) {
        const data = { name: a.name, sortOrder };
        const { id: attributeId } = a.id
          ? await tx.productAttribute.update({ where: { id: a.id }, data })
          : await tx.productAttribute.create({ data: { productId, ...data } });

        const keptOptions = new Set(a.options.map((o) => o.id));
        const goneOptions = [...(current.get(attributeId) ?? [])].filter((id) => !keptOptions.has(id));
        if (goneOptions.length) await tx.productAttributeOption.deleteMany({ where: { id: { in: goneOptions } } });

        for (const [i, o] of a.options.entries()) {
          const option = { label: o.label, isActive: o.isActive, imageId: o.imageId, sortOrder: i };
          if (o.id) await tx.productAttributeOption.update({ where: { id: o.id }, data: option });
          else await tx.productAttributeOption.create({ data: { attributeId, ...option } });
        }
      }

      return presentAttributes(await this.rows(tx, productId));
    });
  }

  private check(input: AttributeInput[], hasSizes: boolean, imageIds: Set<string>) {
    if (input.length + (input.length && hasSizes ? 1 : 0) > MAX_ATTRIBUTES) {
      throw refuse(`A product can have at most ${MAX_ATTRIBUTES} attributes, sizes included.`, 'TOO_MANY_ATTRIBUTES');
    }
    const clean = input.map((a) => {
      const name = cleanName(a.name);
      if (name.toLowerCase() === 'size') throw refuse('Sizes have their own list, with stock. Add them there.', 'ATTRIBUTE_NAME_RESERVED');
      if (a.options.length > MAX_OPTIONS) throw refuse(`${name} can have at most ${MAX_OPTIONS} options.`, 'TOO_MANY_OPTIONS');
      const options = a.options.map((o) => {
        if (o.imageId && !imageIds.has(o.imageId)) throw refuse("Pick one of this product's own photos.", 'IMAGE_NOT_FOUND');
        return { id: o.id, label: cleanName(o.label), imageId: o.imageId ?? null, isActive: o.isActive ?? true };
      });
      if (!options.some((o) => o.isActive)) throw refuse(`${name} needs at least one option that is on.`, 'ATTRIBUTE_NEEDS_OPTION');
      assertNoRepeats(options.map((o) => o.label));
      return { id: a.id, name, options };
    });
    assertNoRepeats(clean.map((a) => a.name));
    return clean;
  }

  private rows(db: Prisma.TransactionClient, productId: string): Promise<AttributeRow[]> {
    return db.productAttribute.findMany({ where: { productId }, ...ATTRIBUTE_INCLUDE });
  }
}
