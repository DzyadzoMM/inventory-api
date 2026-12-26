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
  it("returns 404 with a JSON error", async () => {
    const app = createApp({ checkDatabase, now: () => new Date() });

    const res = await request(app).get("/no-such-route");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not Found" });
  });
});
