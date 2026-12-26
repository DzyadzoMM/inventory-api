import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { checkDatabase, prisma } from "../src/db.js";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /health", () => {
  it("returns 200 when the database answers", async () => {
    const app = createApp({ checkDatabase, now: () => new Date() });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: "ok" });
  });

  it("returns 503 when the database check fails", async () => {
    const app = createApp({
      checkDatabase: () => Promise.reject(new Error("database is down")),
      now: () => new Date(),
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "error", database: "error" });
  });
});

describe("unknown route", () => {
  // An authenticated request gets 404; see tests/authentication.test.ts.
  it("returns 401 to an anonymous request, so routes are not revealed", async () => {
    const app = createApp({ checkDatabase, now: () => new Date() });

    const res = await request(app).get("/no-such-route");

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });
});
