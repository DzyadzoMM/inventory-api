import express, { type ErrorRequestHandler, type Express } from "express";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import type { Clock } from "./auth.js";
import { logger } from "./logger.js";
import { createLoginAttemptLimit } from "./login-limit.js";
import openapiDocument from "./openapi.json" with { type: "json" };
import { requireAuth } from "./require-auth.js";
import { authRouter, protectedAuthRouter } from "./routes/auth.js";
import { healthRouter, type CheckDatabase } from "./routes/health.js";
import { productsRouter } from "./routes/products.js";

export interface AppDependencies {
  checkDatabase: CheckDatabase;
  now: Clock;
}

export function createApp({ checkDatabase, now }: AppDependencies): Express {
  const app = express();

  app.use(pinoHttp({ logger }));
  app.use(express.json());

  app.use(healthRouter(checkDatabase));
  app.use(authRouter(now, createLoginAttemptLimit(now)));

  // Everything below needs a valid Session, including unknown paths.
  app.use(requireAuth(now));
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapiDocument));
  app.use(protectedAuthRouter());
  app.use(productsRouter(now));

  app.use((_req, res) => {
    res.status(404).json({ error: "Not Found" });
  });

  const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
    // express.json() reports a body it cannot parse with this type.
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: "Request body is not valid JSON" });
      return;
    }
    // express.json() reports a body over its size limit with this type.
    if (err?.type === "entity.too.large") {
      res.status(413).json({ error: "Request body is too large" });
      return;
    }
    // Express throws this for a path parameter it cannot decode, such as "%ZZ".
    if (err instanceof URIError) {
      res.status(404).json({ error: "Not Found" });
      return;
    }
    req.log.error({ err }, "unhandled error");
    res.status(500).json({ error: "Internal Server Error" });
  };
  app.use(errorHandler);

  return app;
}
