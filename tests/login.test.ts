import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createWorker } from "../src/auth.js";
import { checkDatabase, prisma } from "../src/db.js";
import { cleanDatabase } from "./clean-database.js";

const password = "correct horse battery";
const loginTime = new Date("2026-03-01T08:00:00.000Z");

function buildApp() {
  return createApp({ checkDatabase, now: () => loginTime });
}

beforeEach(async () => {
  await cleanDatabase();
  await createWorker({ username: "anna", password });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /auth/login", () => {
  it("returns a token that expires one shift (12 hours) after login", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .send({ username: "anna", password });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      token: expect.any(String),
      expiresAt: "2026-03-01T20:00:00.000Z",
    });
    expect(res.body.token.length).toBeGreaterThan(0);
  });

  it("gives a token that differs on every login", async () => {
    const app = buildApp();
    const first = await request(app)
      .post("/auth/login")
      .send({ username: "anna", password });
    const second = await request(app)
      .post("/auth/login")
      .send({ username: "anna", password });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.token).not.toBe(second.body.token);
  });

  it("accepts the username in a different letter case", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .send({ username: "ANNA", password });

    expect(res.status).toBe(200);
  });

  it("returns 401 for a wrong password", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .send({ username: "anna", password: "wrong horse battery" });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Invalid credentials" });
  });

  it("returns the same 401 for an unknown username", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .send({ username: "boris", password });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Invalid credentials" });
  });

  it.each([
    ["a missing password", { username: "anna" }],
    ["a missing username", { password }],
    ["a number as password", { username: "anna", password: 123 }],
    ["null as username", { username: null, password }],
    ["an array", [{ username: "anna", password }]],
  ])("returns 400 for a body with %s", async (_name, body) => {
    const res = await request(buildApp()).post("/auth/login").send(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
  });

  it("returns 400 for a JSON string body", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send('"anna"');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
  });

  it("returns 413 for a body over the size limit", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .send({ username: "anna", password: "x".repeat(200_000) });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Request body is too large" });
  });

  it("returns 400 when the body is not JSON", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .set("Content-Type", "text/plain")
      .send("anna");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: expect.any(String) });
  });
});
