import express, { type ErrorRequestHandler, type Express } from "express";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { logger } from "./logger.js";
import openapiDocument from "./openapi.json" with { type: "json" };
import { healthRouter, type CheckDatabase } from "./routes/health.js";

export interface AppDependencies {
  checkDatabase: CheckDatabase;
}

export function createApp({ checkDatabase }: AppDependencies): Express {
  const app = express();

  app.use(pinoHttp({ logger }));
  app.use(express.json());

  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapiDocument));
  app.use(healthRouter(checkDatabase));

  app.use((_req, res) => {
    res.status(404).json({ error: "Not Found" });
  });

  const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
    req.log.error({ err }, "unhandled error");
    res.status(500).json({ error: "Internal Server Error" });
  };
  app.use(errorHandler);

  return app;
}
