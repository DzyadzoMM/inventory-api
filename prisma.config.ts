import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma CLI does not read .env by itself. Use Node's built-in loader instead of dotenv.
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
  },
});
