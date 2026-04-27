import { EventEmitter } from "events";
import { ArbitrageOpportunity, TradeRecord, ChainId } from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
import { FlashbotsRelay } from "./FlashbotsRelay";
import { GasOracle } from "./GasOracle";
export declare class FlashLoanExecutor extends EventEmitter {
    private contractAddresses;
    private rpcManagers;
    private flashbots;
    private gasOracle;
    private wallet;
    private contracts;
    private queue;
    private executing;
    private activeCount;
    private readonly maxConcurrent;
    constructor(privateKey: string, contractAddresses: Record<ChainId, string>, rpcManagers: Map<ChainId, RPCManager>, flashbots: Map<ChainId, FlashbotsRelay>, gasOracle: GasOracle, maxConcurrent?: number);
    enqueue(opportunity: ArbitrageOpportunity): Promise<TradeRecord>;
    private _drain;
    private _executeWithRetry;
    private _waitForInclusion;
    private _resolveRouters;
}
//# sourceMappingURL=FlashLoanExecutor.d.ts.map