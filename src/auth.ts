import bcrypt from "bcryptjs";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "./db.js";

const BCRYPT_COST = 12;
const MIN_PASSWORD_CHARACTERS = 12;
// bcrypt ignores every byte after the 72nd, so a longer password is rejected (ADR-0002).
const MAX_PASSWORD_BYTES = 72;

export type CreateWorkerFailure =
  "password_too_short" | "password_too_long" | "username_taken";

export class CreateWorkerError extends Error {
  constructor(
    readonly reason: CreateWorkerFailure,
    message: string,
  ) {
    super(message);
    this.name = "CreateWorkerError";
  }
}

export interface NewWorker {
  username: string;
  password: string;
}

export interface CreatedWorker {
  id: number;
  username: string;
}

export async function createWorker({
  username,
  password,
}: NewWorker): Promise<CreatedWorker> {
  // Count Unicode code points, not UTF-16 units, so an emoji is one character.
  if ([...password].length < MIN_PASSWORD_CHARACTERS) {
    throw new CreateWorkerError(
      "password_too_short",
      `Password must be at least ${MIN_PASSWORD_CHARACTERS} characters long.`,
    );
  }
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    throw new CreateWorkerError(
      "password_too_long",
      `Password must be at most ${MAX_PASSWORD_BYTES} bytes long in UTF-8.`,
    );
  }
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const storedUsername = username.toLowerCase();
  try {
    return await prisma.worker.create({
      data: { username: storedUsername, passwordHash },
      select: { id: true, username: true },
    });
  } catch (err) {
    // Usernames are stored lowercase, so the unique index catches any letter case.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new CreateWorkerError(
        "username_taken",
        `A Worker with username "${storedUsername}" already exists.`,
      );
    }
    throw err;
  }
}
