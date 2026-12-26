# 0002. Worker authentication

- Status: accepted
- Date: 2026-12-26

## Context

Only warehouse workers may use the API. Clients can be a browser front end, a mobile app, scanners or scripts. The API runs as one instance on SQLite (ADR-0001).

## Decision

- Clients send a session token in the `Authorization: Bearer <token>` header. We do not use cookies.
- The token is opaque: 32 random bytes from `node:crypto`. The `Session` table stores only the SHA-256 hash of the token.
- A session lives a fixed time from login (`SESSION_TTL_HOURS`, default 12, one shift). It does not renew on activity. There are no refresh tokens.
- `POST /auth/logout` deletes the current session only.
- Passwords are hashed with `bcryptjs` (cost 12). A password must be 12 characters to 72 bytes long. We reject longer passwords, because bcrypt silently ignores bytes after the 72nd.
- There is no registration endpoint. A CLI script creates workers.
- Every route needs authentication by default: a global middleware is mounted after the public routes (`GET /health`, `POST /auth/login`). `/docs` is mounted after it and needs a token too.
- Failed logins are limited per username (5 in 15 minutes) by an in-memory counter.

## Considered options

- **JWT.** Rejected: it needs a new dependency, and logout needs a denylist, which is a session table again. Stateless tokens give nothing to one instance.
- **Cookies.** Rejected: non-browser clients would need extra handling, and cookies need CSRF protection.
- **Open self-registration.** Rejected: anyone who can reach the API would get access to the warehouse.
- **`bcrypt` (native) or `scrypt` from `node:crypto`.** `bcryptjs` was chosen: it needs no native build and has its own types.
- **`express-rate-limit`.** Rejected for now: one instance does not need it.

## Consequences

- A new route is protected unless it is added to the public list on purpose.
- Logout takes effect at once, but each request reads the `Session` table.
- The login attempt counter resets when the server restarts and works only within one instance. If we run several instances (see ADR-0001), the counter must move to shared storage.
- `/docs` needs a valid token. A browser does not send the `Authorization` header when it opens a page, so the docs open only in a client that adds the header.
- Roles, worker deactivation and logout from all devices are not part of this decision.
