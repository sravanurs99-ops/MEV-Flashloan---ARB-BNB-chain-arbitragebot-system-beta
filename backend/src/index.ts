import { createServer } from "http";
import { APP_CONFIG } from "./config/config";
import { ArbitrageBot } from "./bot/ArbitrageBot";
import { createRestAPI } from "./api/RestAPI";
import logger from "./infrastructure/Logger";

const SRC = "Main";

async function main() {
  logger.info(SRC, "=== MEV ARBITRAGE BOT ===");
  logger.info(SRC, `Active chains: ${APP_CONFIG.activeChains.join(", ")}`);

  process.on("uncaughtException", err => {
    logger.error(SRC, "Uncaught exception", err);
  });
  process.on("unhandledRejection", reason => {
    logger.error(SRC, "Unhandled rejection", reason);
  });

  const bot = new ArbitrageBot();

  const app = createRestAPI(bot);
  const server = createServer(app);

  server.listen(APP_CONFIG.port, () => {
    logger.info(SRC, `REST API listening on port ${APP_CONFIG.port}`);
  });

  await bot.start();

  // Graceful shutdown
  const shutdown = (signal: string) => {
    logger.info(SRC, `Received ${signal}, shutting down...`);
    bot.stop();
    server.close(() => {
      logger.info(SRC, "Server closed");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT",  () => shutdown("SIGINT"));
}

main().catch(err => {
  console.error("Fatal error:", err);
  process.exit(1);
});
