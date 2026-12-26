import { Router } from "express";

export type CheckDatabase = () => Promise<void>;

export function healthRouter(checkDatabase: CheckDatabase): Router {
  const router = Router();

  router.get("/health", async (req, res) => {
    try {
      await checkDatabase();
      res.status(200).json({ status: "ok", database: "ok" });
    } catch (err) {
      req.log.error({ err }, "database health check failed");
      res.status(503).json({ status: "error", database: "error" });
    }
  });

  return router;
}
