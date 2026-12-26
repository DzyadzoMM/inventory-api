export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "file:./prisma/dev.db",
  logLevel: process.env.LOG_LEVEL ?? "info",
};
