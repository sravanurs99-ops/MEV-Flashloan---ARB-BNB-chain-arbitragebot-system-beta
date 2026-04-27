import { EventEmitter } from "events";
import { WSEventType } from "../types";
export declare class WebSocketServer extends EventEmitter {
    private wss;
    private clients;
    private messageBuffer;
    private readonly BUFFER_SIZE;
    constructor(port: number);
    private _onClient;
    broadcast<T>(type: WSEventType, payload: T): void;
    private _sendTo;
    pipeLogger(): void;
    get clientCount(): number;
    close(): void;
}
//# sourceMappingURL=WebSocketServer.d.ts.map