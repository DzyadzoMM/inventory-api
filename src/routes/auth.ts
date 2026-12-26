import { Router } from "express";
import { login, logout, type Clock } from "../auth.js";
import type { LoginAttemptLimit } from "../login-limit.js";
import { getSession } from "../require-auth.js";

export function authRouter(now: Clock, loginLimit: LoginAttemptLimit): Router {
  const router = Router();

  router.post("/auth/login", async (req, res) => {
    const body: unknown = req.body;
    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body) ||
      !("username" in body) ||
      !("password" in body) ||
      typeof body.username !== "string" ||
      typeof body.password !== "string"
    ) {
      res.status(400).json({
        error: "Body must be an object with string username and password",
      });
      return;
    }

    if (loginLimit.isBlocked(body.username)) {
      res.status(429).json({ error: "Too many failed login attempts" });
      return;
    }

    const session = await login(
      { username: body.username, password: body.password },
      now(),
    );
    if (!session) {
      loginLimit.recordFailure(body.username);
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    res.status(200).json({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
    });
  });

  return router;
}

// Auth routes that need a Session; mount after requireAuth.
export function protectedAuthRouter(): Router {
  const router = Router();

  router.get("/auth/me", (_req, res) => {
    const { worker } = getSession(res);
    res.status(200).json({ id: worker.id, username: worker.username });
  });

  router.post("/auth/logout", async (_req, res) => {
    await logout(getSession(res).sessionId);
    res.status(204).end();
  });

  return router;
}
