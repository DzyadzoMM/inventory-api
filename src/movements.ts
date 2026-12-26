import type { MovementType, Prisma, Unit } from "../generated/prisma/client.js";
import type { Worker } from "./auth.js";
import { prisma } from "./db.js";

export interface NewMovement {
  productId: number;
  type: MovementType;
  thousandths: number;
  comment: string | null;
  workerId: number;
}

// Fields that are not given stay the same.
export interface MovementChange {
  thousandths?: number;
  comment?: string | null;
}

export interface Correction {
  previousQuantity: number;
  previousComment: string | null;
  createdAt: Date;
  worker: Worker;
}

export interface Movement {
  id: number;
  productId: number;
  type: "receipt" | "write-off";
  quantity: number;
  comment: string | null;
  createdAt: Date;
  worker: Worker;
  // Oldest first.
  corrections: Correction[];
}

export interface MovementPage {
  movements: Movement[];
  // The value of `before` for the next page, or null on the last page.
  nextBefore: number | null;
}

export class ProductArchivedError extends Error {
  constructor() {
    super("The Product is archived");
    this.name = "ProductArchivedError";
  }
}

export class NotEnoughStockError extends Error {
  constructor(stock: number) {
    super(`Not enough Stock: ${stock} available`);
    this.name = "NotEnoughStockError";
  }
}

export class NegativeHistoryError extends Error {
  constructor(movementId: number) {
    super(`Stock would be negative after Movement ${movementId}`);
    this.name = "NegativeHistoryError";
  }
}

export class FractionalPiecesError extends Error {
  constructor() {
    super("quantity must be a whole number for a Product in pieces");
    this.name = "FractionalPiecesError";
  }
}

const THOUSANDTHS_PER_UNIT = 1000;
const MAX_PAGE_MOVEMENTS = 50;

// Returns null when the quantity has more than three decimal places.
export function toThousandths(quantity: number): number | null {
  // 1.005 * 1000 is 1004.9999999999999, so round first and then compare.
  const thousandths = Math.round(quantity * THOUSANDTHS_PER_UNIT);
  return thousandths / THOUSANDTHS_PER_UNIT === quantity ? thousandths : null;
}

function isFractionalPieces(unit: Unit, thousandths: number): boolean {
  return unit === "piece" && thousandths % THOUSANDTHS_PER_UNIT !== 0;
}

const workerFields = { select: { id: true, username: true } } as const;

const movementFields = {
  id: true,
  productId: true,
  type: true,
  thousandths: true,
  comment: true,
  createdAt: true,
  worker: workerFields,
  corrections: {
    orderBy: { id: "asc" },
    select: {
      previousThousandths: true,
      previousComment: true,
      createdAt: true,
      worker: workerFields,
    },
  },
} as const;

type MovementRecord = Prisma.MovementGetPayload<{
  select: typeof movementFields;
}>;

function toMovement({
  type,
  thousandths,
  corrections,
  ...rest
}: MovementRecord): Movement {
  return {
    ...rest,
    type: type === "writeOff" ? "write-off" : type,
    quantity: thousandths / THOUSANDTHS_PER_UNIT,
    corrections: corrections.map(({ previousThousandths, ...correction }) => ({
      previousQuantity: previousThousandths / THOUSANDTHS_PER_UNIT,
      ...correction,
    })),
  };
}

// Stock by Product id, calculated from the Movements (ADR-0003). A Product
// without Movements is not in the map. Without an id it covers all Products.
async function sumMovements(
  db: Prisma.TransactionClient,
  productId?: number,
): Promise<Map<number, number>> {
  const sums = await db.movement.groupBy({
    by: ["productId", "type"],
    where: { productId },
    _sum: { thousandths: true },
  });
  const stock = new Map<number, number>();
  for (const { productId, type, _sum } of sums) {
    const sum = _sum.thousandths ?? 0;
    stock.set(
      productId,
      (stock.get(productId) ?? 0) + (type === "receipt" ? sum : -sum),
    );
  }
  return stock;
}

export async function getStock(
  productId: number,
  db: Prisma.TransactionClient = prisma,
): Promise<number> {
  const stock = await sumMovements(db, productId);
  return (stock.get(productId) ?? 0) / THOUSANDTHS_PER_UNIT;
}

// Stock by Product id. A Product without Movements is not in the map.
export async function getAllStock(): Promise<Map<number, number>> {
  const stock = await sumMovements(prisma);
  return new Map(
    [...stock].map(([id, thousandths]) => [
      id,
      thousandths / THOUSANDTHS_PER_UNIT,
    ]),
  );
}

// Returns null when no Product has this id.
export async function recordMovement(
  movement: NewMovement,
  createdAt: Date,
): Promise<Movement | null> {
  const { productId, type, thousandths } = movement;
  // The adapter has one connection, so queries of other requests can run inside
  // this transaction, and a rollback would undo them too. So a rejected Movement
  // returns its error before any write, and the error is thrown afterwards.
  const result = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { unit: true, archivedAt: true },
    });
    if (!product) {
      return null;
    }
    if (product.archivedAt) {
      return new ProductArchivedError();
    }
    if (isFractionalPieces(product.unit, thousandths)) {
      return new FractionalPiecesError();
    }
    if (type === "writeOff") {
      const stock = (await sumMovements(tx, productId)).get(productId) ?? 0;
      if (thousandths > stock) {
        return new NotEnoughStockError(stock / THOUSANDTHS_PER_UNIT);
      }
    }
    return tx.movement.create({
      data: { ...movement, createdAt },
      select: movementFields,
    });
  });
  if (result instanceof Error) {
    throw result;
  }
  return result && toMovement(result);
}

// Returns the id of the first Movement of the Product after which Stock would be
// negative if the changed Movement had this quantity, or null if there is none.
async function findNegativeStock(
  db: Prisma.TransactionClient,
  productId: number,
  changed: { id: number; thousandths: number },
): Promise<number | null> {
  const movements = await db.movement.findMany({
    where: { productId },
    orderBy: { id: "asc" },
    select: { id: true, type: true, thousandths: true },
  });
  let stock = 0;
  for (const { id, type, ...recorded } of movements) {
    const thousandths =
      id === changed.id ? changed.thousandths : recorded.thousandths;
    stock += type === "receipt" ? thousandths : -thousandths;
    if (stock < 0) {
      return id;
    }
  }
  return null;
}

// Whether a Movement of the Product, or an earlier value in its Corrections, is
// not a whole number of Units.
export async function hasFractionalQuantity(
  db: Prisma.TransactionClient,
  productId: number,
): Promise<boolean> {
  const movements = await db.movement.findMany({
    where: { productId },
    select: { thousandths: true },
  });
  const corrections = await db.correction.findMany({
    where: { movement: { productId } },
    select: { previousThousandths: true },
  });
  return [
    ...movements.map(({ thousandths }) => thousandths),
    ...corrections.map(({ previousThousandths }) => previousThousandths),
  ].some((thousandths) => isFractionalPieces("piece", thousandths));
}

// Changes a recorded Movement and keeps its earlier values in a Correction by
// this Worker. A change to the same values leaves no Correction. Returns null
// when no Movement has this id.
export async function correctMovement(
  id: number,
  change: MovementChange,
  workerId: number,
  createdAt: Date,
): Promise<Movement | null> {
  // A rejected change returns its error, as in recordMovement.
  const result = await prisma.$transaction(async (tx) => {
    const found = await tx.movement.findUnique({
      where: { id },
      select: {
        ...movementFields,
        product: { select: { unit: true, archivedAt: true } },
      },
    });
    if (!found) {
      return null;
    }
    const { product, ...current } = found;
    // This check is first: an Archived Product also rejects an empty change.
    if (product.archivedAt) {
      return new ProductArchivedError();
    }
    const { thousandths = current.thousandths, comment = current.comment } =
      change;
    if (thousandths === current.thousandths && comment === current.comment) {
      return current;
    }
    if (isFractionalPieces(product.unit, thousandths)) {
      return new FractionalPiecesError();
    }
    if (thousandths !== current.thousandths) {
      const negativeId = await findNegativeStock(tx, current.productId, {
        id,
        thousandths,
      });
      if (negativeId !== null) {
        return new NegativeHistoryError(negativeId);
      }
    }
    return tx.movement.update({
      where: { id },
      data: {
        thousandths,
        comment,
        corrections: {
          create: {
            previousThousandths: current.thousandths,
            previousComment: current.comment,
            workerId,
            createdAt,
          },
        },
      },
      select: movementFields,
    });
  });
  if (result instanceof Error) {
    throw result;
  }
  return result && toMovement(result);
}

// Movements of one page, newest first in the order of recording. With `before`,
// only Movements recorded before the Movement with this id. Returns null when no
// Product has this id.
export async function getHistory(
  productId: number,
  before?: number,
): Promise<MovementPage | null> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      movements: {
        where: { id: { lt: before } },
        orderBy: { id: "desc" },
        // One more than a page shows whether there is a next page.
        take: MAX_PAGE_MOVEMENTS + 1,
        select: movementFields,
      },
    },
  });
  if (!product) {
    return null;
  }
  const movements = product.movements
    .slice(0, MAX_PAGE_MOVEMENTS)
    .map(toMovement);
  const hasNextPage = product.movements.length > MAX_PAGE_MOVEMENTS;
  return {
    movements,
    nextBefore: hasNextPage ? (movements.at(-1)?.id ?? null) : null,
  };
}
