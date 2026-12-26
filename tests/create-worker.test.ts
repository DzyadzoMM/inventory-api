import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { CreateWorkerError, createWorker } from "../src/auth.js";
import { prisma } from "../src/db.js";
import { cleanDatabase } from "./clean-database.js";

const validPassword = "correct horse battery";

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("createWorker", () => {
  it("creates a Worker and stores a mixed-case username in lowercase", async () => {
    const worker = await createWorker({
      username: "Anna.Kovalenko",
      password: validPassword,
    });

    expect(worker).toEqual({
      id: expect.any(Number),
      username: "anna.kovalenko",
    });
  });

  it("rejects a password shorter than 12 characters", async () => {
    const result = createWorker({ username: "anna", password: "elevenchars" });

    await expect(result).rejects.toThrow(CreateWorkerError);
    await expect(result).rejects.toMatchObject({
      reason: "password_too_short",
    });
  });

  it("rejects a password longer than 72 bytes in UTF-8", async () => {
    // 37 Cyrillic letters: only 37 characters, but 74 bytes in UTF-8.
    const password = "ї".repeat(37);

    const result = createWorker({ username: "anna", password });

    await expect(result).rejects.toThrow(CreateWorkerError);
    await expect(result).rejects.toMatchObject({ reason: "password_too_long" });
  });

  it("accepts a password of exactly 72 bytes", async () => {
    const worker = await createWorker({
      username: "anna",
      password: "a".repeat(72),
    });

    expect(worker.username).toBe("anna");
  });

  it("rejects a username that already exists in another letter case", async () => {
    await createWorker({ username: "anna", password: validPassword });

    const result = createWorker({ username: "ANNA", password: validPassword });

    await expect(result).rejects.toThrow(CreateWorkerError);
    await expect(result).rejects.toMatchObject({ reason: "username_taken" });
  });
});
