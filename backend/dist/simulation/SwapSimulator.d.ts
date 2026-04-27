import { PoolState, GasEstimate } from "../types";
/**
 * Pure AMM math — no network calls.
 * All amounts in raw token units (respecting decimals).
 */
export declare class SwapSimulator {
    static simulateV2Swap(pool: PoolState, tokenIn: string, amountIn: bigint): {
        amountOut: bigint;
        priceImpact: number;
        newReserve0: bigint;
        newReserve1: bigint;
    };
    static simulateV3Swap(pool: PoolState, tokenIn: string, amountIn: bigint): {
        amountOut: bigint;
        priceImpact: number;
    };
    static simulatePath(steps: Array<{
        pool: PoolState;
        tokenIn: string;
        amountIn: bigint;
    }>): {
        finalAmountOut: bigint;
        stepResults: Array<{
            amountOut: bigint;
            priceImpact: number;
        }>;
        totalPriceImpact: number;
    };
    static calculateNetProfit(amountIn: bigint, amountOut: bigint, flashLoanPremiumBps: number, gasEstimate: GasEstimate, nativeTokenPrice: number): {
        grossProfit: bigint;
        flashLoanFee: bigint;
        gasCostWei: bigint;
        netProfitWei: bigint;
        netProfitUsd: number;
        isProfitable: boolean;
    };
    static findOptimalAmount(pools: PoolState[], tokenIn: string, maxAmount: bigint, flashLoanPremiumBps: number): bigint;
    static applySlippage(amount: bigint, slippageBps: number): bigint;
    static formatAmount(amount: bigint, decimals: number): string;
    static parseAmount(amount: string, decimals: number): bigint;
}
//# sourceMappingURL=SwapSimulator.d.ts.map