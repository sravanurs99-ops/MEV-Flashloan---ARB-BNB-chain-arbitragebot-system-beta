import { EventEmitter } from "events";
import { PoolState, DEXConfig, ChainId } from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
export declare class PoolStateManager extends EventEmitter {
    private rpc;
    private pools;
    private contracts;
    private tokenCache;
    private readonly chainId;
    constructor(chainId: ChainId, rpc: RPCManager);
    init(dexConfigs: DEXConfig[], tokenPairs: [string, string][]): Promise<void>;
    private _initV2Pool;
    private _initV3Pool;
    private _onV2Sync;
    private _onV3Swap;
    private _getTokenInfo;
    getAllPools(): PoolState[];
    getPool(address: string): PoolState | undefined;
    getPoolsByTokenPair(tokenA: string, tokenB: string): PoolState[];
    destroy(): void;
}
//# sourceMappingURL=PoolStateManager.d.ts.map