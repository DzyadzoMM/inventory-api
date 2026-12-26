import type { MovementType, Prisma } from "../generated/prisma/client.js";
import type { Worker } from "./auth.js";
import { prisma } from "./db.js";

export interface NewMovement {
  productId: number;
  type: MovementType;
  thousandths: number;
  comment: string | null;
  workerId: number;
}

export interface Movement {
  id: number;
  productId: number;
  type: "receipt" | "write-off";
  quantity: number;
  comment: string | null;
  createdAt: Date;
  worker: Worker;
}

export interface MovementPage {
  movements: Movement[];
  // The value of `before` for the next page, or null on the last page.
  nextBefore: number | null;
}

export class NotEnoughStockError extends Error {
  constructor(stock: number) {
    super(`Not enough Stock: ${stock} available`);
    this.name = "NotEnoughStockError";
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

const movementFields = {
  id: true,
  productId: true,
  type: true,
  thousandths: true,
  comment: true,
  createdAt: true,
  worker: { select: { id: true, username: true } },
} as const;

type MovementRecord = Prisma.MovementGetPayload<{
  select: typeof movementFields;
}>;

function toMovement({ type, thousandths, ...rest }: MovementRecord): Movement {
  return {
    ...rest,
    type: type === "writeOff" ? "write-off" : type,
    quantity: thousandths / THOUSANDTHS_PER_UNIT,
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

export async function getStock(productId: number): Promise<number> {
  const stock = await sumMovements(prisma, productId);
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
      select: { unit: true },
    });
    if (!product) {
      return null;
    }
    if (product.unit === "piece" && thousandths % THOUSANDTHS_PER_UNIT !== 0) {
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
