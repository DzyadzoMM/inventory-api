import { prisma } from "../src/db.js";

// The order matters: the database refuses to delete a Worker or a Product that
// has Movements.
export async function cleanProducts(): Promise<void> {
  await prisma.movement.deleteMany();
  await prisma.product.deleteMany();
}

export async function cleanDatabase(): Promise<void> {
  await cleanProducts();
  await prisma.session.deleteMany();
  await prisma.worker.deleteMany();
}
