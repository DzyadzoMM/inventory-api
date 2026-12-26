import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "../generated/prisma/client.js";
import { config } from "./config.js";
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

export interface Worker {
  id: number;
  username: string;
}

export async function createWorker({
  username,
  password,
}: NewWorker): Promise<Worker> {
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

export type Clock = () => Date;

export interface Credentials {
  username: string;
  password: string;
}

export interface NewSession {
  token: string;
  expiresAt: Date;
}

const TOKEN_BYTES = 32;
const MS_PER_HOUR = 60 * 60 * 1000;

// Compared against when the username is unknown, so the response time does
// not reveal whether a username exists (ADR-0002). Created once, on first use.
let dummyPasswordHash: Promise<string> | undefined;
function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= bcrypt.hash(
    randomBytes(TOKEN_BYTES).toString("base64url"),
    BCRYPT_COST,
  );
  return dummyPasswordHash;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Returns null for an unknown username and for a wrong password alike.
export async function login(
  { username, password }: Credentials,
  loginTime: Date,
): Promise<NewSession | null> {
  const worker = await prisma.worker.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true, passwordHash: true },
  });
  const passwordHash = worker?.passwordHash ?? (await getDummyPasswordHash());
  const passwordMatches = await bcrypt.compare(password, passwordHash);
  if (!worker || !passwordMatches) {
    return null;
  }

  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(
    loginTime.getTime() + config.sessionTtlHours * MS_PER_HOUR,
  );
  // Only the hash is stored, so a leaked database gives no usable token.
  await prisma.session.create({
    data: {
      workerId: worker.id,
      tokenHash: hashToken(token),
      createdAt: loginTime,
      expiresAt,
    },
  });
  return { token, expiresAt };
}

export interface AuthenticatedSession {
  worker: Worker;
  sessionId: number;
}

// Returns null when no Session has this token or the Session has expired.
export async function authenticate(
  token: string,
  requestTime: Date,
): Promise<AuthenticatedSession | null> {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      expiresAt: true,
      worker: { select: { id: true, username: true } },
    },
  });
  if (!session) {
    return null;
  }
  if (session.expiresAt <= requestTime) {
    // deleteMany, not delete: a parallel request may have removed it already.
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  return { worker: session.worker, sessionId: session.id };
}

// Ends one Session only; the Worker's other Sessions keep working (ADR-0002).
export async function logout(sessionId: number): Promise<void> {
  // deleteMany, not delete: a parallel logout may have removed it already.
  await prisma.session.deleteMany({ where: { id: sessionId } });
}
