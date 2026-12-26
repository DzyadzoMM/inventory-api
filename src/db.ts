import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient, type Prisma } from "../generated/prisma/client.js";
import { config } from "./config.js";

const adapter = new PrismaBetterSqlite3({ url: config.databaseUrl });

export const prisma = new PrismaClient({ adapter });

// Runs a check and its write in one transaction. To reject a change, the callback
// returns an error instead of throwing it, and this function throws it after the
// transaction. The adapter has one connection, so queries of other requests can
// run inside this transaction, and a rollback would undo them too.
export async function runTransaction<T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<Exclude<T, Error>> {
  const result = await prisma.$transaction(callback);
  if (result instanceof Error) {
    throw result;
  }
  return result as Exclude<T, Error>;
}

export async function checkDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}
