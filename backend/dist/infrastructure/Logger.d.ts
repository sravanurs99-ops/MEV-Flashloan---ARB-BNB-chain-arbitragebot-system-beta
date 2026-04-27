import { EventEmitter } from "events";
import { LogEntry } from "../types";
type LogLevel = "debug" | "info" | "warn" | "error";
declare class Logger extends EventEmitter {
    private minLevel;
    private history;
    private readonly MAX_HISTORY;
    constructor(minLevel?: LogLevel);
    private log;
    debug(source: string, msg: string, data?: unknown): void;
    info(source: string, msg: string, data?: unknown): void;
    warn(source: string, msg: string, data?: unknown): void;
    error(source: string, msg: string, data?: unknown): void;
    getHistory(limit?: number): LogEntry[];
    setLevel(level: LogLevel): void;
}
export declare const logger: Logger;
export default logger;
//# sourceMappingURL=Logger.d.ts.map