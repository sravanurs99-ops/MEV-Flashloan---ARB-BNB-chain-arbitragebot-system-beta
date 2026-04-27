import { EventEmitter } from "events";
import { LogEntry } from "../types";

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0, info: 1, warn: 2, error: 3,
};

const COLORS: Record<LogLevel, string> = {
  debug: "\x1b[36m",  // cyan
  info:  "\x1b[32m",  // green
  warn:  "\x1b[33m",  // yellow
  error: "\x1b[31m",  // red
};
const RESET = "\x1b[0m";

class Logger extends EventEmitter {
  private minLevel: LogLevel;
  private history: LogEntry[] = [];
  private readonly MAX_HISTORY = 5_000;

  constructor(minLevel: LogLevel = "info") {
    super();
    this.minLevel = minLevel;
  }

  private log(level: LogLevel, source: string, message: string, data?: unknown): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[this.minLevel]) return;

    const entry: LogEntry = {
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
    process.stdout.write(
      `${color}${ts} ${tag} ${src} ${message}${dataStr}${RESET}\n`
    );

    // Emit for WebSocket broadcast
    this.emit("log", entry);
  }

  debug(source: string, msg: string, data?: unknown): void { this.log("debug", source, msg, data); }
  info (source: string, msg: string, data?: unknown): void { this.log("info",  source, msg, data); }
  warn (source: string, msg: string, data?: unknown): void { this.log("warn",  source, msg, data); }
  error(source: string, msg: string, data?: unknown): void { this.log("error", source, msg, data); }

  getHistory(limit = 200): LogEntry[] {
    return this.history.slice(-limit);
  }

  setLevel(level: LogLevel): void {
    this.minLevel = level;
  }
}

function bigIntReplacer(_: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export const logger = new Logger(
  (process.env.LOG_LEVEL as LogLevel) ?? "info"
);

export default logger;
