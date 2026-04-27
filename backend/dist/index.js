"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const http_1 = require("http");
const config_1 = require("./config/config");
const ArbitrageBot_1 = require("./bot/ArbitrageBot");
const RestAPI_1 = require("./api/RestAPI");
const Logger_1 = __importDefault(require("./infrastructure/Logger"));
const SRC = "Main";
async function main() {
    Logger_1.default.info(SRC, "=== MEV ARBITRAGE BOT ===");
    Logger_1.default.info(SRC, `Active chains: ${config_1.APP_CONFIG.activeChains.join(", ")}`);
    process.on("uncaughtException", err => {
        Logger_1.default.error(SRC, "Uncaught exception", err);
    });
    process.on("unhandledRejection", reason => {
        Logger_1.default.error(SRC, "Unhandled rejection", reason);
    });
    const bot = new ArbitrageBot_1.ArbitrageBot();
    const app = (0, RestAPI_1.createRestAPI)(bot);
    const server = (0, http_1.createServer)(app);
    server.listen(config_1.APP_CONFIG.port, () => {
        Logger_1.default.info(SRC, `REST API listening on port ${config_1.APP_CONFIG.port}`);
    });
    await bot.start();
    // Graceful shutdown
    const shutdown = (signal) => {
        Logger_1.default.info(SRC, `Received ${signal}, shutting down...`);
        bot.stop();
        server.close(() => {
            Logger_1.default.info(SRC, "Server closed");
            process.exit(0);
        });
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}
main().catch(err => {
    console.error("Fatal error:", err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map