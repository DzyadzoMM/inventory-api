import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Apply all migrations to the test database once, before any test file runs.
export default function setup(): void {
  const testEnv = parseEnv(readFileSync(".env.test", "utf8"));
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: testEnv.DATABASE_URL },
    stdio: "ignore",
  });
}
