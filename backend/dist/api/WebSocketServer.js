"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketServer = void 0;
const ws_1 = require("ws");
const events_1 = require("events");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "WebSocketServer";
class WebSocketServer extends events_1.EventEmitter {
    wss;
    clients = new Set();
    messageBuffer = [];
    BUFFER_SIZE = 500;
    constructor(port) {
        super();
        this.wss = new ws_1.WebSocketServer({ port });
        this.wss.on("connection", (ws) => this._onClient(ws));
        this.wss.on("error", err => Logger_1.default.error(SRC, "WSS error", err));
        Logger_1.default.info(SRC, `WebSocket server listening on port ${port}`);
    }
    _onClient(ws) {
        this.clients.add(ws);
        Logger_1.default.info(SRC, `Client connected (total: ${this.clients.size})`);
        // Send buffered recent events
        const replay = this.messageBuffer.slice(-50);
        for (const event of replay) {
            this._sendTo(ws, event);
        }
        ws.on("message", (raw) => {
            try {
                const msg = JSON.parse(raw.toString());
                this.emit("client_message", msg, ws);
            }
            catch { }
        });
        ws.on("close", () => {
            this.clients.delete(ws);
            Logger_1.default.info(SRC, `Client disconnected (total: ${this.clients.size})`);
        });
        ws.on("error", err => {
            Logger_1.default.warn(SRC, "Client WS error", err);
            this.clients.delete(ws);
        });
    }
    broadcast(type, payload) {
        const event = { type, payload, timestamp: Date.now() };
        // Buffer
        this.messageBuffer.push(event);
        if (this.messageBuffer.length > this.BUFFER_SIZE)
            this.messageBuffer.shift();
        const json = JSON.stringify(event, bigIntReplacer);
        for (const ws of this.clients) {
            if (ws.readyState === ws_1.WebSocket.OPEN) {
                ws.send(json);
            }
        }
    }
    _sendTo(ws, event) {
        if (ws.readyState === ws_1.WebSocket.OPEN) {
            ws.send(JSON.stringify(event, bigIntReplacer));
        }
    }
    pipeLogger() {
        Logger_1.default.on("log", (entry) => {
            this.broadcast("LOG_ENTRY", entry);
        });
    }
    get clientCount() {
        return this.clients.size;
    }
    close() {
        for (const ws of this.clients)
            ws.close();
        this.wss.close();
    }
}
exports.WebSocketServer = WebSocketServer;
function bigIntReplacer(_, value) {
    return typeof value === "bigint" ? value.toString() : value;
}
//# sourceMappingURL=WebSocketServer.js.map