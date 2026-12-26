import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createWorker } from "../src/auth.js";
import { checkDatabase, prisma } from "../src/db.js";
import { cleanDatabase } from "./clean-database.js";

const password = "correct horse battery";
const wrongPassword = "wrong horse battery";
const MS_PER_MINUTE = 60 * 1000;

// A clock that tests move forward by hand.
function controllableClock(start: Date) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advanceMinutes: (minutes: number) => {
      current += minutes * MS_PER_MINUTE;
    },
  };
}

function setup() {
  const clock = controllableClock(new Date("2026-03-01T08:00:00.000Z"));
  const app = createApp({ checkDatabase, now: clock.now });
  const loginAs = (username: string, pw: string) =>
    request(app).post("/auth/login").send({ username, password: pw });
  return { clock, loginAs };
}

beforeEach(async () => {
  await cleanDatabase();
  await createWorker({ username: "anna", password });
  await createWorker({ username: "boris", password });
});

afterAll(async () => {
  await prisma.$disconnect();
});

// Each login runs bcrypt (cost 12), and these tests log in up to 7 times.
describe("POST /auth/login attempt limit", { timeout: 30_000 }, () => {
  it("returns 429 after 5 failed logins, even with the right password", async () => {
    const { loginAs } = setup();
    for (let i = 0; i < 5; i++) {
      expect((await loginAs("anna", wrongPassword)).status).toBe(401);
    }

    const right = await loginAs("anna", password);
    expect(right.status).toBe(429);
    expect(right.body).toEqual({ error: "Too many failed login attempts" });

    const wrong = await loginAs("anna", wrongPassword);
    expect(wrong.status).toBe(429);
    expect(wrong.body).toEqual({ error: "Too many failed login attempts" });
  });

  it("counts the username in any letter case", async () => {
    const { loginAs } = setup();
    for (const username of ["anna", "ANNA", "Anna", "aNNa", "annA"]) {
      expect((await loginAs(username, wrongPassword)).status).toBe(401);
    }

    expect((await loginAs("AnNa", password)).status).toBe(429);
  });

  it("keeps counting failures after a successful login", async () => {
    const { loginAs } = setup();
    for (let i = 0; i < 4; i++) {
      await loginAs("anna", wrongPassword);
    }
    expect((await loginAs("anna", password)).status).toBe(200);
    expect((await loginAs("anna", wrongPassword)).status).toBe(401);

    expect((await loginAs("anna", password)).status).toBe(429);
  });

  it("does not limit another username", async () => {
    const { loginAs } = setup();
    for (let i = 0; i < 5; i++) {
      await loginAs("anna", wrongPassword);
    }

    expect((await loginAs("boris", password)).status).toBe(200);
    expect((await loginAs("boris", wrongPassword)).status).toBe(401);
  });

  it("allows login with the right password again after the window ends", async () => {
    const { clock, loginAs } = setup();
    for (let i = 0; i < 5; i++) {
      await loginAs("anna", wrongPassword);
      clock.advanceMinutes(1);
    }
    // The first failure was 5 minutes ago: the window lasts 10 more minutes.
    clock.advanceMinutes(9);
    expect((await loginAs("anna", password)).status).toBe(429);

    clock.advanceMinutes(1);
    expect((await loginAs("anna", password)).status).toBe(200);
  });
});
