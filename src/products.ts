import { Prisma, type Unit } from "../generated/prisma/client.js";
import { prisma } from "./db.js";
import { getAllStock, getStock } from "./movements.js";

export interface NewProduct {
  name: string;
  sku: string;
  unit: Unit;
}

export interface Product extends NewProduct {
  id: number;
  stock: number;
}

export class SkuTakenError extends Error {
  constructor(sku: string) {
    super(`A Product with SKU "${sku}" already exists`);
    this.name = "SkuTakenError";
  }
}

const productFields = { id: true, name: true, sku: true, unit: true } as const;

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
    return { ...product, stock: 0 };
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
}

// Changes only the given fields. Returns null when no Product has this id.
export async function changeProduct(
  id: number,
  { name, sku }: ProductChange,
): Promise<Product | null> {
  const storedSku = sku === undefined ? undefined : toStoredSku(sku);
  try {
    const product = await prisma.product.update({
      where: { id },
      data: { name, sku: storedSku },
      select: productFields,
    });
    return { ...product, stock: await getStock(id) };
  } catch (err) {
    if (storedSku !== undefined && hasPrismaCode(err, "P2002")) {
      throw new SkuTakenError(storedSku);
    }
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
  return product && { ...product, stock: await getStock(id) };
}

// SQLite cannot sort in Ukrainian alphabetical order, so the sort is done here.
// This sensitivity treats letters that differ only in case as equal.
const collator = new Intl.Collator("uk", { sensitivity: "accent" });

export async function listProducts(): Promise<Product[]> {
  const products = await prisma.product.findMany({ select: productFields });
  const stock = await getAllStock();
  return products
    .map((product) => ({ ...product, stock: stock.get(product.id) ?? 0 }))
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) || collator.compare(a.sku, b.sku),
    );
}
