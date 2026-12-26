import { Prisma, type Unit } from "../generated/prisma/client.js";
import { prisma } from "./db.js";
import {
  getAllStock,
  getStock,
  hasFractionalQuantity,
  ProductArchivedError,
} from "./movements.js";

export interface NewProduct {
  name: string;
  sku: string;
  unit: Unit;
}

export interface Product extends NewProduct {
  id: number;
  stock: number;
  archived: boolean;
}

export class SkuTakenError extends Error {
  constructor(sku: string) {
    super(`A Product with SKU "${sku}" already exists`);
    this.name = "SkuTakenError";
  }
}

export class FractionalHistoryError extends Error {
  constructor() {
    super(
      "unit cannot change to piece: the history of the Product has fractional quantities",
    );
    this.name = "FractionalHistoryError";
  }
}

export class ProductHasStockError extends Error {
  constructor(stock: number) {
    super(`Cannot archive a Product with Stock: ${stock} left`);
    this.name = "ProductHasStockError";
  }
}

const productFields = {
  id: true,
  name: true,
  sku: true,
  unit: true,
  archivedAt: true,
} as const;

type ProductRecord = Prisma.ProductGetPayload<{ select: typeof productFields }>;

function toProduct(
  { archivedAt, ...rest }: ProductRecord,
  stock: number,
): Product {
  return { ...rest, stock, archived: archivedAt !== null };
}

// SKUs are stored uppercase, so the unique index catches any letter case.
export function toStoredSku(sku: string): string {
  return sku.toUpperCase();
}

function hasPrismaCode(err: unknown, code: string): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === code
  );
}

export async function createProduct(
  { name, sku, unit }: NewProduct,
  createdAt: Date,
): Promise<Product> {
  const storedSku = toStoredSku(sku);
  try {
    const product = await prisma.product.create({
      data: { name, sku: storedSku, unit, createdAt },
      select: productFields,
    });
    return toProduct(product, 0);
  } catch (err) {
    if (hasPrismaCode(err, "P2002")) {
      throw new SkuTakenError(storedSku);
    }
    throw err;
  }
}

export interface ProductChange {
  name?: string;
  sku?: string;
  unit?: Unit;
}

// Changes only the given fields. Returns null when no Product has this id.
export async function changeProduct(
  id: number,
  { name, sku, unit }: ProductChange,
): Promise<Product | null> {
  const storedSku = sku === undefined ? undefined : toStoredSku(sku);
  // A rejected change returns its error, as in recordMovement.
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.product.findUnique({
      where: { id },
      select: { archivedAt: true },
    });
    if (!current) {
      return null;
    }
    if (current.archivedAt) {
      return new ProductArchivedError();
    }
    if (unit === "piece" && (await hasFractionalQuantity(tx, id))) {
      return new FractionalHistoryError();
    }
    try {
      return await tx.product.update({
        where: { id },
        data: { name, sku: storedSku, unit },
        select: productFields,
      });
    } catch (err) {
      // The failed update wrote nothing, and SQLite keeps the transaction open.
      // A search for the SKU before the update is not enough: a new Product of
      // another request can take the SKU in between.
      if (storedSku !== undefined && hasPrismaCode(err, "P2002")) {
        return new SkuTakenError(storedSku);
      }
      throw err;
    }
  });
  if (result instanceof Error) {
    throw result;
  }
  return result && toProduct(result, await getStock(id));
}

// An Archived Product stays as it is. Returns null when no Product has this id.
export async function archiveProduct(
  id: number,
  archivedAt: Date,
): Promise<Product | null> {
  // A rejected change returns its error, as in recordMovement.
  const result = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({
      where: { id },
      select: productFields,
    });
    if (!product || product.archivedAt) {
      return product;
    }
    const stock = await getStock(id, tx);
    if (stock > 0) {
      return new ProductHasStockError(stock);
    }
    return tx.product.update({
      where: { id },
      data: { archivedAt },
      select: productFields,
    });
  });
  if (result instanceof Error) {
    throw result;
  }
  // An Archived Product always has zero Stock.
  return result && toProduct(result, 0);
}

// A Product that is not archived stays as it is. Returns null when no Product
// has this id.
export async function unarchiveProduct(id: number): Promise<Product | null> {
  try {
    const product = await prisma.product.update({
      where: { id },
      data: { archivedAt: null },
      select: productFields,
    });
    return toProduct(product, await getStock(id));
  } catch (err) {
    if (hasPrismaCode(err, "P2025")) {
      return null;
    }
    throw err;
  }
}

// Returns null when no Product has this id.
export async function getProduct(id: number): Promise<Product | null> {
  const product = await prisma.product.findUnique({
    where: { id },
    select: productFields,
  });
  return product && toProduct(product, await getStock(id));
}

// SQLite cannot sort in Ukrainian alphabetical order, so the sort is done here.
// This sensitivity treats letters that differ only in case as equal.
const collator = new Intl.Collator("uk", { sensitivity: "accent" });

// Returns only Archived Products, or only Products that are not archived.
export async function listProducts(archived: boolean): Promise<Product[]> {
  const products = await prisma.product.findMany({
    where: { archivedAt: archived ? { not: null } : null },
    select: productFields,
  });
  const stock = await getAllStock();
  return products
    .map((product) => toProduct(product, stock.get(product.id) ?? 0))
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) || collator.compare(a.sku, b.sku),
    );
}
