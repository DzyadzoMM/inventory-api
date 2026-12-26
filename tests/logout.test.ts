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

async function loginAsAnna(app: ReturnType<typeof buildApp>): Promise<string> {
  const res = await request(app)
    .post("/auth/login")
    .send({ username: "anna", password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

function logout(app: ReturnType<typeof buildApp>, token: string) {
  return request(app)
    .post("/auth/logout")
    .set("Authorization", `Bearer ${token}`);
}

function getMe(app: ReturnType<typeof buildApp>, token: string) {
  return request(app).get("/auth/me").set("Authorization", `Bearer ${token}`);
}

beforeEach(async () => {
  await cleanDatabase();
  await createWorker({ username: "anna", password });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /auth/logout", () => {
  it("returns 204 with no body for a valid token", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);

    const res = await logout(app, token);

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
  });

  it("makes the token stop working at once", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);
    await logout(app, token);

    const res = await getMe(app, token);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });

  it("keeps the Worker's other Sessions working", async () => {
    const app = buildApp();
    const phoneToken = await loginAsAnna(app);
    const tabletToken = await loginAsAnna(app);
    await logout(app, phoneToken);

    const res = await getMe(app, tabletToken);

    expect(res.status).toBe(200);
  });

  it("returns 401 without a token", async () => {
    const res = await request(buildApp()).post("/auth/logout");

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Unauthorized" });
  });
});
