# inventory-api

Inventory API for a small shop. A signed-in Worker creates, views and edits the Products that the shop keeps in its warehouse.

## Requirements

- Node.js 26 or newer
- npm

## Setup

```sh
npm install          # also generates the Prisma client
cp .env.example .env
npm run db:migrate   # create prisma/dev.db and apply migrations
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

| Variable            | Default                | Meaning                                                 |
| ------------------- | ---------------------- | ------------------------------------------------------- |
| `PORT`              | `3000`                 | HTTP port                                               |
| `DATABASE_URL`      | `file:./prisma/dev.db` | SQLite file, relative to the project                    |
| `LOG_LEVEL`         | `info`                 | pino log level (`silent` in tests)                      |
| `SESSION_TTL_HOURS` | `12`                   | Session lifetime from login, in hours (positive number) |

## Database

- `npm run db:generate` regenerates the Prisma client after a schema change.
- `npm run db:migrate` creates and applies a migration.

Models: `Worker` (a person who can use the API), `Session` (a Worker signed in on one device; stores only the SHA-256 hash of the token) and `Product` (a kind of goods with a name, a unique SKU and a Unit). See `GLOSSARY.md`.

`npm test` applies all migrations to `prisma/test.db` before the tests run.

## Workers

There is no registration endpoint. An operator creates a Worker from the command line:

```sh
npm run user:create -- <username>
```

The command asks for the password twice, with hidden input. Rules:

- The username is case-insensitive and is stored in lowercase.
- The password must be at least 12 characters and at most 72 bytes in UTF-8. A longer password is rejected, not truncated.
- A username that already exists, in any letter case, is refused.

On an error the command prints a message and exits with code 1. If standard input is not a terminal, the command reads the password from the first two lines of input.

## Endpoints

| Method | Path            | Responses                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`       | `200 {"status":"ok","database":"ok"}`; `503 {"status":"error","database":"error"}` if the DB fails                                                                                                                                                                                                                                                                                 |
| POST   | `/auth/login`   | Body `{"username":"...","password":"..."}`. `200 {"token":"...","expiresAt":"<ISO 8601>"}`; `400 {"error":"..."}` if the body is not an object with string `username` and `password`; `401 {"error":"Invalid credentials"}` for an unknown username or a wrong password; `429 {"error":"Too many failed login attempts"}` after 5 failed logins for the username within 15 minutes |
| GET    | `/auth/me`      | Needs a token. `200 {"id":1,"username":"anna"}` for the signed-in Worker                                                                                                                                                                                                                                                                                                           |
| POST   | `/auth/logout`  | Needs a token. `204` with no body. Ends only the current Session: the token stops working at once, the Worker's other Sessions keep working                                                                                                                                                                                                                                        |
| GET    | `/products`     | Needs a token. `200` array of all Products, sorted by name in Ukrainian alphabetical order without regard to letter case, then by SKU                                                                                                                                                                                                                                              |
| POST   | `/products`     | Needs a token. Body `{"name":"...","sku":"...","unit":"..."}`. `201` Product; `400` if the body is not valid; `409` if another Product has the SKU                                                                                                                                                                                                                                 |
| GET    | `/products/:id` | Needs a token. `200` Product; `404 {"error":"Product not found"}` for an unknown id or an id that is not a positive integer                                                                                                                                                                                                                                                        |
| PATCH  | `/products/:id` | Needs a token. Body with `name`, `sku` or both. `200` Product; `400` if the body is not valid, has no field to change or has `unit`; `404` as above; `409` if another Product has the SKU                                                                                                                                                                                          |

A Product is `{"id":1,"name":"Цвях","sku":"NAIL-1","unit":"kilogram"}`. The Unit is `piece`, `kilogram`, `litre` or `metre`. A name has 1–200 characters and a SKU 1–64, after spaces at both ends are removed. The SKU is case-insensitive and is stored in uppercase. Two Products can have the same name.

The username is case-insensitive. A Session expires `SESSION_TTL_HOURS` after login. After 5 failed logins for one username, login for it is refused until 15 minutes after the first failure, even with the right password. The counter is in memory: it resets on restart and works within one instance (ADR-0002).

Every route needs the header `Authorization: Bearer <token>`, except `GET /health`, `POST /auth/login` and `/docs`. A missing header, another scheme, an unknown token or an expired Session returns `401 {"error":"Unauthorized"}`. This also applies to unknown paths, so anonymous callers cannot find out which routes exist. A new route is protected by default: mount it after `requireAuth` in `src/app.ts`.

Unknown routes return `404 {"error":"Not Found"}` to an authenticated request. A path parameter that cannot be URL-decoded, such as `/products/%ZZ`, returns the same response. A request body that is not valid JSON returns `400 {"error":"Request body is not valid JSON"}`. Unhandled errors return `500 {"error":"Internal Server Error"}`.

When you add or change a route, update `src/openapi.json`.
