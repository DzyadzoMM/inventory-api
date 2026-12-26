import { createApp } from "./app.js";
import { config } from "./config.js";
import { checkDatabase } from "./db.js";
import { logger } from "./logger.js";

const app = createApp({ checkDatabase, now: () => new Date() });

app.listen(config.port, () => {
  logger.info(`Server listening on port ${config.port}`);
});
