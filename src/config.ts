function readSessionTtlHours(): number {
  const raw = process.env.SESSION_TTL_HOURS ?? "12";
  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new Error(
      `SESSION_TTL_HOURS must be a positive number, got "${raw}".`,
    );
  }
  return hours;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "file:./prisma/dev.db",
  logLevel: process.env.LOG_LEVEL ?? "info",
  sessionTtlHours: readSessionTtlHours(),
};
