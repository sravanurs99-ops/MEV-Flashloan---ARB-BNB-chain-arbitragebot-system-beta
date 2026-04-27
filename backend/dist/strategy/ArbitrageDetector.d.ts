import { EventEmitter } from "events";
import { ArbitrageOpportunity, ChainId, BotConfig } from "../types";
import { PoolStateManager } from "../data/PoolStateManager";
import { DecisionEngine } from "./DecisionEngine";
import { GasOracle } from "../execution/GasOracle";
export declare class ArbitrageDetector extends EventEmitter {
    private poolManager;
    private decisionEngine;
    private gasOracle;
    private config;
    private scanning;
    private readonly chainId;
    private ethPriceUsd;
    private activeOpportunities;
    private readonly antihoneypotBlacklist;
    constructor(chainId: ChainId, poolManager: PoolStateManager, decisionEngine: DecisionEngine, gasOracle: GasOracle, config: BotConfig);
    setEthPrice(price: number): void;
    start(): void;
    stop(): void;
    private _onPoolUpdate;
    private _checkOpportunity;
    private _checkTriangular;
    private _getPriceDiffBps;
    private _calcMaxTradeSizeForPool;
    private _clamp;
    private _isHoneypot;
    flagHoneypot(tokenAddress: string): void;
    updateConfig(config: BotConfig): void;
    getActiveOpportunities(): ArbitrageOpportunity[];
}
//# sourceMappingURL=ArbitrageDetector.d.ts.map