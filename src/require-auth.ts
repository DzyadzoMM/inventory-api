import type { RequestHandler, Response } from "express";
import { authenticate, type AuthenticatedSession, type Clock } from "./auth.js";

const BEARER_PREFIX = "Bearer ";

// Mounted after the public routes, so every later route and the 404 handler
// need a valid Session (ADR-0002).
export function requireAuth(now: Clock): RequestHandler {
  return async (req, res, next) => {
    const header = req.get("Authorization") ?? "";
    const session = header.startsWith(BEARER_PREFIX)
      ? await authenticate(header.slice(BEARER_PREFIX.length), now())
      : null;
    if (!session) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    res.locals.session = session;
    next();
  };
}

// The current Worker and Session. Call only in a handler behind requireAuth.
export function getSession(res: Response): AuthenticatedSession {
  return res.locals.session as AuthenticatedSession;
}
