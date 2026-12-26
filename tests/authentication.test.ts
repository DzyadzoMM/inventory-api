import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createWorker, type Worker } from "../src/auth.js";
import { checkDatabase, prisma } from "../src/db.js";
import { cleanDatabase } from "./clean-database.js";

const password = "correct horse battery";
const loginTime = new Date("2026-03-01T08:00:00.000Z");

const UNAUTHORIZED = { error: "Unauthorized" };

let currentTime: Date;
let anna: Worker;

// The clock the app reads; a test moves it to simulate time passing.
function buildApp() {
  return createApp({ checkDatabase, now: () => currentTime });
}

async function loginAsAnna(app = buildApp()): Promise<string> {
  const res = await request(app)
    .post("/auth/login")
    .send({ username: "anna", password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

function getMe(app: ReturnType<typeof buildApp>, token: string) {
  return request(app).get("/auth/me").set("Authorization", `Bearer ${token}`);
}

beforeEach(async () => {
  currentTime = loginTime;
  await cleanDatabase();
  anna = await createWorker({ username: "anna", password });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /auth/me", () => {
  it("returns the signed-in Worker", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);

    const res = await getMe(app, token);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: anna.id, username: "anna" });
  });
});

describe("a protected route", () => {
  it("returns 401 without an Authorization header", async () => {
    const res = await request(buildApp()).get("/auth/me");

    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
  });

  it("returns 401 for a valid token sent with another scheme", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);

    // "Digest " has the same length as "Bearer ", so only the scheme differs.
    const res = await request(app)
      .get("/auth/me")
      .set("Authorization", `Digest ${token}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
  });

  it("returns 401 for an unknown token", async () => {
    const res = await getMe(buildApp(), "no-such-token");

    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
  });
});

describe("Session expiry", () => {
  // The Session from loginAsAnna expires at 20:00, 12 hours after login.
  it("accepts the token until the moment the Session expires", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);
    currentTime = new Date("2026-03-01T19:59:59.999Z");

    const res = await getMe(app, token);

    expect(res.status).toBe(200);
  });

  it("returns 401 once the Session has expired", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);
    currentTime = new Date("2026-03-01T20:00:00.000Z");

    const res = await getMe(app, token);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
  });

  it("deletes the expired Session when it is found", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);
    currentTime = new Date("2026-03-01T20:00:00.000Z");

    await getMe(app, token);

    // Agreed seam: the deletion is not visible over HTTP.
    expect(await prisma.session.count()).toBe(0);
  });
});

describe("an unknown path", () => {
  it("returns 404 to an authenticated request for an unknown path", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);

    const res = await request(app)
      .get("/no-such-route")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not Found" });
  });
});

describe("the API docs", () => {
  it.each(["/docs", "/docs/", "/docs/swagger-ui.css"])(
    "returns 401 for %s without a token",
    async (path) => {
      const res = await request(buildApp()).get(path);

      expect(res.status).toBe(401);
      expect(res.body).toEqual(UNAUTHORIZED);
    },
  );

  it("serves the API docs to a signed-in Worker", async () => {
    const app = buildApp();
    const token = await loginAsAnna(app);

    const res = await request(app)
      .get("/docs/")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.type).toBe("text/html");
  });
});

describe("routes without a token", () => {
  it("serves GET /health", async () => {
    const res = await request(buildApp()).get("/health");

    expect(res.status).toBe(200);
  });

  it("serves POST /auth/login", async () => {
    const res = await request(buildApp())
      .post("/auth/login")
      .send({ username: "anna", password });

    expect(res.status).toBe(200);
  });
});
