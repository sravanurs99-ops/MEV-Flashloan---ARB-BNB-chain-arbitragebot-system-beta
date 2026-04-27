import { WebSocketServer as WSS, WebSocket } from "ws";
import { EventEmitter } from "events";
import { WSEvent, WSEventType, LogEntry } from "../types";
import logger from "../infrastructure/Logger";

const SRC = "WebSocketServer";

export class WebSocketServer extends EventEmitter {
  private wss: WSS;
  private clients = new Set<WebSocket>();
  private messageBuffer: WSEvent[] = [];
  private readonly BUFFER_SIZE = 500;

  constructor(port: number) {
    super();
    this.wss = new WSS({ port });
    this.wss.on("connection", (ws: WebSocket) => this._onClient(ws));
    this.wss.on("error", err => logger.error(SRC, "WSS error", err));
    logger.info(SRC, `WebSocket server listening on port ${port}`);
  }

  private _onClient(ws: WebSocket): void {
    this.clients.add(ws);
    logger.debug(SRC, `Client connected (total: ${this.clients.size})`);

    // Send buffered recent events
    const replay = this.messageBuffer.slice(-50);
    for (const event of replay) {
      this._sendTo(ws, event);
    }

    ws.on("message", (raw: Buffer) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; payload?: unknown };
        this.emit("client_message", msg, ws);
      } catch {}
    });

    ws.on("close", () => {
      this.clients.delete(ws);
      logger.debug(SRC, `Client disconnected (total: ${this.clients.size})`);
    });

    ws.on("error", err => {
      logger.warn(SRC, "Client WS error", err);
      this.clients.delete(ws);
    });
  }

  broadcast<T>(type: WSEventType, payload: T): void {
    const event: WSEvent<T> = { type, payload, timestamp: Date.now() };

    // Buffer
    this.messageBuffer.push(event as WSEvent);
    if (this.messageBuffer.length > this.BUFFER_SIZE) this.messageBuffer.shift();

    const json = JSON.stringify(event, bigIntReplacer);
    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(json);
      }
    }
  }

  private _sendTo(ws: WebSocket, event: WSEvent): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event, bigIntReplacer));
    }
  }

  pipeLogger(): void {
    logger.on("log", (entry: LogEntry) => {
      this.broadcast("LOG_ENTRY", entry);
    });
  }

  get clientCount(): number {
    return this.clients.size;
  }

  close(): void {
    for (const ws of this.clients) ws.close();
    this.wss.close();
  }
}

function bigIntReplacer(_: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}
