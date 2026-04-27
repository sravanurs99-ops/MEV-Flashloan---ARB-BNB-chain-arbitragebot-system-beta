import { ethers } from "ethers";
import { EventEmitter } from "events";
import { ChainId, ChainConfig } from "../types";
export declare class RPCManager extends EventEmitter {
    private readonly chainId;
    private endpoints;
    private wsEndpoints;
    private activeIndex;
    private activeWsIndex;
    private healthCheckInterval?;
    constructor(chainId: ChainId, config: ChainConfig);
    /** Returns true if this manager has at least one usable endpoint */
    static hasEndpoints(config: {
        rpcUrls: string[];
        wsUrls: string[];
    }): boolean;
    /** Get the fastest healthy HTTP provider */
    getProvider(): ethers.JsonRpcProvider;
    /** Get WebSocket provider for streaming */
    getWsProvider(): ethers.WebSocketProvider | ethers.JsonRpcProvider;
    /** Execute a call with automatic failover */
    call<T>(fn: (provider: ethers.JsonRpcProvider) => Promise<T>): Promise<T>;
    startHealthChecks(intervalMs?: number): void;
    stopHealthChecks(): void;
    private _healthCheck;
    getLatencies(): Record<string, number>;
    destroy(): Promise<void>;
}
//# sourceMappingURL=RPCManager.d.ts.map