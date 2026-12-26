# inventory-api

Inventory API for a small shop. This is the project skeleton: it has no business logic yet.

## Requirements

- Node.js 26 or newer
- npm

## Setup

```sh
npm install          # also generates the Prisma client
cp .env.example .env
```

## Run

```sh
npm run dev          # watch mode, readable logs
npm run build        # compile to dist/
npm start            # run the compiled server
```

Check that the server works:

```sh
curl -i http://localhost:3000/health
```

API docs: http://localhost:3000/docs

## Test and check

```sh
npm test             # Vitest + Supertest, uses prisma/test.db (see .env.test)
npm run typecheck
npm run lint
npm run format
```

## Configuration

| Variable       | Default                | Meaning                              |
| -------------- | ---------------------- | ------------------------------------ |
| `PORT`         | `3000`                 | HTTP port                            |
| `DATABASE_URL` | `file:./prisma/dev.db` | SQLite file, relative to the project |
| `LOG_LEVEL`    | `info`                 | pino log level (`silent` in tests)   |

## Database

- `npm run db:generate` regenerates the Prisma client after a schema change.
- `npm run db:migrate` creates and applies a migration.

The schema has no models yet.

## Endpoints

| Method | Path      | Responses                                                                                          |
| ------ | --------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/health` | `200 {"status":"ok","database":"ok"}`; `503 {"status":"error","database":"error"}` if the DB fails |

Unknown routes return `404 {"error":"Not Found"}`. Unhandled errors return `500 {"error":"Internal Server Error"}`.

When you add or change a route, update `src/openapi.json`.
