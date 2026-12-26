# inventory-api

Inventory API for a small shop. A signed-in Worker manages the Products that the shop keeps in its warehouse, records Receipts and Write-offs, corrects recorded Movements, sees the current Stock and the Movement history of each Product, and archives Products that the shop no longer works with.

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

API docs: http://localhost:3000/docs. They need a token, like every protected route. A browser does not send the `Authorization` header when it opens a page, so use a client that adds the header to every request, for example a browser extension. The same document is in `src/openapi.json`.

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

Models: `Worker` (a person who can use the API), `Session` (a Worker signed in on one device; stores only the SHA-256 hash of the token), `Product` (a kind of goods with a name, a unique SKU and a Unit; it has an archive time while it is archived), `Movement` (a Receipt or a Write-off of one Product, with the Worker who recorded it; the quantity is stored in thousandths of the Unit) and `Correction` (the quantity and comment of a Movement before a change, with the Worker who made it). Stock is not stored: it is calculated from the Movements (ADR-0003). The database refuses to delete a Worker or a Product that has Movements, and a Worker or a Movement that has Corrections. See `GLOSSARY.md`.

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

| Method | Path                       | Responses                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                  | `200 {"status":"ok","database":"ok"}`; `503 {"status":"error","database":"error"}` if the DB fails                                                                                                                                                                                                                                                                                                                                                             |
| POST   | `/auth/login`              | Body `{"username":"...","password":"..."}`. `200 {"token":"...","expiresAt":"<ISO 8601>"}`; `400 {"error":"..."}` if the body is not an object with string `username` and `password`; `401 {"error":"Invalid credentials"}` for an unknown username or a wrong password; `429 {"error":"Too many failed login attempts"}` after 5 failed logins for the username within 15 minutes                                                                             |
| GET    | `/auth/me`                 | Needs a token. `200 {"id":1,"username":"anna"}` for the signed-in Worker                                                                                                                                                                                                                                                                                                                                                                                       |
| POST   | `/auth/logout`             | Needs a token. `204` with no body. Ends only the current Session: the token stops working at once, the Worker's other Sessions keep working                                                                                                                                                                                                                                                                                                                    |
| GET    | `/products`                | Needs a token. `200` array of Products that are not archived, or only Archived Products with the query `archived=true`, sorted by name in Ukrainian alphabetical order without regard to letter case, then by SKU; `400 {"error":"archived must be true"}` for another value of `archived`                                                                                                                                                                     |
| POST   | `/products`                | Needs a token. Body `{"name":"...","sku":"...","unit":"..."}`. `201` Product; `400` if the body is not valid; `409` if another Product has the SKU                                                                                                                                                                                                                                                                                                             |
| GET    | `/products/:id`            | Needs a token. `200` Product; `404 {"error":"Product not found"}` for an unknown id or an id that is not a positive integer                                                                                                                                                                                                                                                                                                                                    |
| PATCH  | `/products/:id`            | Needs a token. Body with any of `name`, `sku` and `unit`. `200` Product; `400` if the body is not valid or has no field to change; `404` as above; `409` if another Product has the SKU, the Product is archived, or the Unit cannot change to `piece`                                                                                                                                                                                                         |
| POST   | `/products/:id/archive`    | Needs a token. No body. `200` Product; `404` as above; `409 {"error":"Cannot archive a Product with Stock: 5 left"}` if the Stock is not zero                                                                                                                                                                                                                                                                                                                  |
| POST   | `/products/:id/unarchive`  | Needs a token. No body. `200` Product; `404` as above                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST   | `/products/:id/receipts`   | Needs a token. Body `{"quantity":15,"comment":"..."}`, `comment` is optional. `201` Movement; `400` if the body is not valid; `404` as above; `409 {"error":"The Product is archived"}`                                                                                                                                                                                                                                                                        |
| POST   | `/products/:id/write-offs` | Needs a token. Body and responses as for a Receipt, and `409 {"error":"Not enough Stock: 5 available"}` if the quantity is larger than the Stock                                                                                                                                                                                                                                                                                                               |
| GET    | `/products/:id/movements`  | Needs a token. Optional query `before=<movement id>`. `200` page of Movements; `400 {"error":"before must be a positive integer"}` if `before` is not valid; `404` as above                                                                                                                                                                                                                                                                                    |
| PATCH  | `/movements/:id`           | Needs a token. Body with `quantity`, `comment` or both; `null` clears the comment. `200` Movement; `400` if the body is not valid, has no field to change, or has `productId` or `type`; `404 {"error":"Movement not found"}` for an unknown id or an id that is not a positive integer; `409 {"error":"Stock would be negative after Movement 2"}` if Stock would be negative after any Movement in the history, or `409 {"error":"The Product is archived"}` |

A Product is `{"id":1,"name":"Цвях","sku":"NAIL-1","unit":"kilogram","stock":12.5,"archived":false}`. The Stock is all Receipts minus all Write-offs, `0` without Movements, and never negative. The Unit is `piece`, `kilogram`, `litre` or `metre`. A name has 1–200 characters and a SKU 1–64, after spaces at both ends are removed. The SKU is case-insensitive and is stored in uppercase. Two Products can have the same name.

Only a Product with zero Stock can be archived. An Archived Product rejects every change of its fields, new Movements and Corrections with `409`, also when the change would change nothing. It and its history can still be opened by id, and its SKU stays taken. Archiving an Archived Product, or bringing back a Product that is not archived, returns `200` and changes nothing.

The Unit can change even if the Product has Movements. Recorded quantities are not converted: 100 pieces become 100 kilograms. A change to `piece` is rejected with `409` if a Movement or a Correction of the Product has a fractional quantity.

A Movement is `{"id":2,"productId":1,"type":"write-off","quantity":2.5,"comment":"damaged","createdAt":"<ISO 8601>","worker":{"id":1,"username":"anna"},"corrections":[]}`. The type is `receipt` or `write-off`. The quantity is a number greater than 0 and at most 1,000,000, with at most three decimal places, or a whole number for pieces. A comment has at most 500 characters after spaces at both ends are removed; an empty comment is stored as `null`. The server sets the author (the signed-in Worker) and the time.

Any Worker can correct the quantity and the comment of any Movement. The author and the time of the Movement stay the same, and each change adds a Correction to `corrections`, oldest first: `{"previousQuantity":100,"previousComment":null,"createdAt":"<ISO 8601>","worker":{"id":2,"username":"olena"}}`. A change to the same values leaves no Correction. A Movement cannot be deleted, and its Product and type cannot change: an opposite Movement fixes these mistakes.

A page of Movements is `{"movements":[...],"nextBefore":null}`. It holds at most 50 Movements of one Product, newest first in the order in which they were recorded. To read the next page, send `nextBefore` as `before`; on the last page it is `null`. A Movement recorded between two requests does not shift the pages.

The username is case-insensitive. A Session expires `SESSION_TTL_HOURS` after login. After 5 failed logins for one username, login for it is refused until 15 minutes after the first failure, even with the right password. The counter is in memory: it resets on restart and works within one instance (ADR-0002).

Every route needs the header `Authorization: Bearer <token>`, except `GET /health` and `POST /auth/login`. A missing header, another scheme, an unknown token or an expired Session returns `401 {"error":"Unauthorized"}`. This also applies to `/docs` and to unknown paths, so anonymous callers cannot find out which routes exist. A new route is protected by default: mount it after `requireAuth` in `src/app.ts`.

Unknown routes return `404 {"error":"Not Found"}` to an authenticated request. A path parameter that cannot be URL-decoded, such as `/products/%ZZ`, returns the same response. A request body that is not valid JSON returns `400 {"error":"Request body is not valid JSON"}`. A request body over 100 KB returns `413 {"error":"Request body is too large"}`. Unhandled errors return `500 {"error":"Internal Server Error"}`.

When you add or change a route, update `src/openapi.json`.
