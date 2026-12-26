import { Prisma, type Unit } from "../generated/prisma/client.js";
import { prisma } from "./db.js";
import { getAllStock, getStock, hasFractionalQuantity } from "./movements.js";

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

export class FractionalHistoryError extends Error {
  constructor() {
    super(
      "unit cannot change to piece: the history of the Product has fractional quantities",
    );
    this.name = "FractionalHistoryError";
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
    if (unit === "piece" && (await hasFractionalQuantity(tx, id))) {
      return new FractionalHistoryError();
    }
    // A write that fails changes nothing. Its error is caught here, inside the
    // transaction, so that a taken SKU does not cause a rollback either.
    try {
      return await tx.product.update({
        where: { id },
        data: { name, sku: storedSku, unit },
        select: productFields,
      });
    } catch (err) {
      if (storedSku !== undefined && hasPrismaCode(err, "P2002")) {
        return new SkuTakenError(storedSku);
      }
      if (hasPrismaCode(err, "P2025")) {
        return null;
      }
      throw err;
    }
  });
  if (result instanceof Error) {
    throw result;
  }
  return result && { ...result, stock: await getStock(id) };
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
