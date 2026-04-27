"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = void 0;
const events_1 = require("events");
const LEVEL_RANK = {
    debug: 0, info: 1, warn: 2, error: 3,
};
const COLORS = {
    debug: "\x1b[36m", // cyan
    info: "\x1b[32m", // green
    warn: "\x1b[33m", // yellow
    error: "\x1b[31m", // red
};
const RESET = "\x1b[0m";
class Logger extends events_1.EventEmitter {
    minLevel;
    history = [];
    MAX_HISTORY = 5_000;
    constructor(minLevel = "info") {
        super();
        this.minLevel = minLevel;
    }
    log(level, source, message, data) {
        if (LEVEL_RANK[level] < LEVEL_RANK[this.minLevel])
            return;
        const entry = {
            level,
            message,
            data,
            timestamp: Date.now(),
            source,
        };
        // Circular buffer
        if (this.history.length >= this.MAX_HISTORY) {
            this.history.shift();
        }
        this.history.push(entry);
        // Console output
        const ts = new Date(entry.timestamp).toISOString();
        const color = COLORS[level];
        const tag = `[${level.toUpperCase().padEnd(5)}]`;
        const src = `[${source}]`;
        const dataStr = data !== undefined ? ` ${JSON.stringify(data, bigIntReplacer)}` : "";
        process.stdout.write(`${color}${ts} ${tag} ${src} ${message}${dataStr}${RESET}\n`);
        // Emit for WebSocket broadcast
        this.emit("log", entry);
    }
    debug(source, msg, data) { this.log("debug", source, msg, data); }
    info(source, msg, data) { this.log("info", source, msg, data); }
    warn(source, msg, data) { this.log("warn", source, msg, data); }
    error(source, msg, data) { this.log("error", source, msg, data); }
    getHistory(limit = 200) {
        return this.history.slice(-limit);
    }
    setLevel(level) {
        this.minLevel = level;
    }
}
function bigIntReplacer(_, value) {
    return typeof value === "bigint" ? value.toString() : value;
}
exports.logger = new Logger(process.env.LOG_LEVEL ?? "info");
exports.default = exports.logger;
//# sourceMappingURL=Logger.js.map