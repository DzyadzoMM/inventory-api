# 0001. Tech stack

- Status: accepted
- Date: 2026-12-26

## Context

We build an inventory API for a small shop from scratch. One small team works on it. The data volume is small. Node.js 26 is installed on the development machine. Docker and a PostgreSQL server are not.

## Decision

- Language: TypeScript, `strict` mode, ESM.
- Runtime: Node.js 26 or newer.
- HTTP framework: Express 5.
- ORM: Prisma 7 with the `@prisma/adapter-better-sqlite3` driver adapter.
- Database: SQLite (a file, no server).
- Tests: Vitest and Supertest. Tests use a separate SQLite file.
- Logging: pino and pino-http; pino-pretty only in development.
- API docs: OpenAPI 3.1 in `src/openapi.json`, served by swagger-ui-express at `/docs`.
- Lint and format: ESLint with typescript-eslint, Prettier.

TypeScript stays on 6.0 because typescript-eslint does not support 7.x yet.

## Consequences

- No database server to install or run.
- SQLite fits one shop. If we need many concurrent writers or several app instances, we move to PostgreSQL. Prisma keeps this move mostly a change of adapter and provider.
- Prisma 7 does not read `.env` by itself. `prisma.config.ts` loads it with Node's `process.loadEnvFile`, so we do not need `dotenv`.
