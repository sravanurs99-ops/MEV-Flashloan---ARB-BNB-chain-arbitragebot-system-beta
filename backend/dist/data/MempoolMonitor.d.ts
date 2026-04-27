import { EventEmitter } from "events";
import { RPCManager } from "../infrastructure/RPCManager";
export declare class MempoolMonitor extends EventEmitter {
    private rpc;
    private provider;
    private active;
    private pendingTxBuffer;
    private processedCount;
    private filteredCount;
    constructor(rpc: RPCManager);
    start(): void;
    stop(): void;
    private _processPendingTx;
    private _decodeMethod;
    getStats(): {
        processed: number;
        filtered: number;
        bufferSize: number;
    };
}
//# sourceMappingURL=MempoolMonitor.d.ts.map