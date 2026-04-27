import { GasEstimate } from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
export declare class GasOracle {
    private rpc;
    private cachedBaseFee;
    private lastFetchMs;
    private readonly CACHE_TTL_MS;
    constructor(rpc: RPCManager);
    getBaseFee(): Promise<bigint>;
    /**
     * Build EIP-1559 gas params with a competitive priority fee.
     * maxFeePerGas = baseFee * 2 + priorityFee  (generous upper bound)
     */
    getGasParams(priorityGwei?: number): Promise<{
        maxFeePerGas: bigint;
        maxPriorityFeePerGas: bigint;
    }>;
    /**
     * Estimate total gas for an arbitrage transaction.
     * @param swapHops - number of swap steps
     * @param includesV3 - whether any hop uses Uniswap V3
     */
    estimateArbitrageGas(swapHops: number, includesV3?: boolean): Promise<GasEstimate>;
    /** Check if current gas price exceeds our configured maximum */
    isGasAcceptable(maxGasPriceGwei: number): Promise<boolean>;
    /**
     * Compute the minimum USD profit required for a trade to be worth executing.
     * Formula: gasCostUsd * multiplier
     * This is the primary profitability gate — static MIN_PROFIT_USD is only a floor.
     */
    computeMinProfitUsd(swapHops: number, nativePriceUsd: number, multiplier: number, includesV3?: boolean): Promise<number>;
    /** Get base fee in gwei as a human-readable number */
    getBaseFeeGwei(): Promise<number>;
}
//# sourceMappingURL=GasOracle.d.ts.map