import { Router } from "express";
import { login, type Clock } from "../auth.js";

export function authRouter(now: Clock): Router {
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

    const session = await login(
      { username: body.username, password: body.password },
      now(),
    );
    if (!session) {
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
