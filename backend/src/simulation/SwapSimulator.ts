import { PoolState, SwapStep, TokenInfo, GasEstimate } from "../types";
import { ethers } from "ethers";

const PRECISION = BigInt(1e18);

/**
 * Pure AMM math — no network calls.
 * All amounts in raw token units (respecting decimals).
 */
export class SwapSimulator {
  // ── Uniswap V2 / Sushiswap constant-product AMM ───────────────────────────
  static simulateV2Swap(
    pool: PoolState,
    tokenIn: string,
    amountIn: bigint
  ): { amountOut: bigint; priceImpact: number; newReserve0: bigint; newReserve1: bigint } {
    const isToken0In = pool.token0.address.toLowerCase() === tokenIn.toLowerCase();
    const reserveIn  = isToken0In ? pool.reserve0 : pool.reserve1;
    const reserveOut = isToken0In ? pool.reserve1 : pool.reserve0;

    if (reserveIn === BigInt(0) || reserveOut === BigInt(0)) {
      throw new Error(`Pool ${pool.address} has zero reserves`);
    }

    // Apply LP fee: fee = pool.fee bps out of 10000
    const feeBps = BigInt(pool.fee);
    const amountInWithFee = amountIn * (BigInt(10_000) - feeBps);
    const numerator   = amountInWithFee * reserveOut;
    const denominator = reserveIn * BigInt(10_000) + amountInWithFee;
    const amountOut   = numerator / denominator;

    // Price impact = 1 - (newSpot / oldSpot)
    const spotBefore = Number(reserveOut * PRECISION / reserveIn) / Number(PRECISION);
    const newReserveIn  = isToken0In ? pool.reserve0 + amountIn : pool.reserve1 + amountIn;
    const newReserveOut = isToken0In ? pool.reserve1 - amountOut : pool.reserve0 - amountOut;
    const spotAfter = Number(newReserveOut * PRECISION / newReserveIn) / Number(PRECISION);
    const priceImpact = Math.abs((spotAfter - spotBefore) / spotBefore);

    return {
      amountOut,
      priceImpact,
      newReserve0: isToken0In ? newReserveIn : newReserveOut,
      newReserve1: isToken0In ? newReserveOut : newReserveIn,
    };
  }

  // ── Uniswap V3 tick-math approximation ────────────────────────────────────
  static simulateV3Swap(
    pool: PoolState,
    tokenIn: string,
    amountIn: bigint
  ): { amountOut: bigint; priceImpact: number } {
    if (!pool.sqrtPriceX96 || pool.liquidity === undefined) {
      throw new Error(`V3 pool ${pool.address} missing price state`);
    }

    const isToken0In = pool.token0.address.toLowerCase() === tokenIn.toLowerCase();
    const sqrtPrice = pool.sqrtPriceX96;
    const L = pool.liquidity;
    const feePips = BigInt(pool.fee * 100); // Convert bps to pips (e.g., 30 bps = 3000 pips)

    // Approximate output using concentrated liquidity formula
    // Δy = L * (√P_after - √P_before) for token0→token1
    // This is a first-order approximation; full tick math requires crossing ticks
    const Q96 = BigInt(2) ** BigInt(96);
    const price = Number(sqrtPrice * sqrtPrice) / Number(Q96 * Q96);

    const amountInNet = amountIn * (BigInt(1_000_000) - feePips) / BigInt(1_000_000);

    let amountOut: bigint;
    let priceImpact: number;

    if (isToken0In) {
      // Δy ≈ Δx * price (near current price, small trades)
      const rawOut = (amountInNet * sqrtPrice * sqrtPrice) / (Q96 * Q96);
      amountOut = rawOut;
      const impact = Number(amountInNet) / (Number(L) / Math.sqrt(price));
      priceImpact = Math.min(impact, 1);
    } else {
      const rawOut = (amountInNet * Q96 * Q96) / (sqrtPrice * sqrtPrice);
      amountOut = rawOut;
      const impact = Number(amountInNet) / (Number(L) * Math.sqrt(price));
      priceImpact = Math.min(impact, 1);
    }

    return { amountOut, priceImpact };
  }

  // ── Multi-hop simulation ────────────────────────────────────────────────────
  static simulatePath(
    steps: Array<{ pool: PoolState; tokenIn: string; amountIn: bigint }>
  ): {
    finalAmountOut: bigint;
    stepResults: Array<{ amountOut: bigint; priceImpact: number }>;
    totalPriceImpact: number;
  } {
    let currentAmount = steps[0].amountIn;
    const stepResults: Array<{ amountOut: bigint; priceImpact: number }> = [];
    let compositeImpact = 0;

    for (const step of steps) {
      step.amountIn = currentAmount;
      let result: { amountOut: bigint; priceImpact: number };

      if (step.pool.sqrtPriceX96 !== undefined) {
        result = SwapSimulator.simulateV3Swap(step.pool, step.tokenIn, currentAmount);
      } else {
        const r = SwapSimulator.simulateV2Swap(step.pool, step.tokenIn, currentAmount);
        result = { amountOut: r.amountOut, priceImpact: r.priceImpact };
      }

      stepResults.push(result);
      currentAmount = result.amountOut;
      compositeImpact = 1 - (1 - compositeImpact) * (1 - result.priceImpact);
    }

    return {
      finalAmountOut: currentAmount,
      stepResults,
      totalPriceImpact: compositeImpact,
    };
  }

  // ── Profit calculation ──────────────────────────────────────────────────────
  static calculateNetProfit(
    amountIn: bigint,
    amountOut: bigint,
    flashLoanPremiumBps: number,
    gasEstimate: GasEstimate,
    nativeTokenPrice: number
  ): {
    grossProfit: bigint;
    flashLoanFee: bigint;
    gasCostWei: bigint;
    netProfitWei: bigint;
    netProfitUsd: number;
    isProfitable: boolean;
  } {
    const flashLoanFee = (amountIn * BigInt(flashLoanPremiumBps)) / BigInt(10_000);
    const grossProfit = amountOut > amountIn + flashLoanFee
      ? amountOut - amountIn - flashLoanFee
      : BigInt(0);

    const gasCostWei = gasEstimate.totalCostWei;
    const netProfitWei = grossProfit > gasCostWei
      ? grossProfit - gasCostWei
      : BigInt(0);

    const netProfitEth = Number(netProfitWei) / 1e18;
    const netProfitUsd = netProfitEth * nativeTokenPrice;

    return {
      grossProfit,
      flashLoanFee,
      gasCostWei,
      netProfitWei,
      netProfitUsd,
      isProfitable: netProfitUsd > 0,
    };
  }

  // ── Optimal flash loan amount (binary search) ──────────────────────────────
  static findOptimalAmount(
    pools: PoolState[],
    tokenIn: string,
    maxAmount: bigint,
    flashLoanPremiumBps: number
  ): bigint {
    // Binary search for amount that maximises profit
    let lo = BigInt(0);
    let hi = maxAmount;
    let bestAmount = BigInt(0);
    let bestProfit = BigInt(0);

    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / BigInt(2);
      if (mid === BigInt(0)) break;

      try {
        // Simulate 2-hop arbitrage: DEX A → DEX B → back
        const step1 = pools[0];
        const step2 = pools[1];

        const r1 = step1.sqrtPriceX96
          ? SwapSimulator.simulateV3Swap(step1, tokenIn, mid)
          : SwapSimulator.simulateV2Swap(step1, tokenIn, mid);

        const r2 = step2.sqrtPriceX96
          ? SwapSimulator.simulateV3Swap(step2, step1.token0.address === tokenIn ? step1.token1.address : step1.token0.address, r1.amountOut)
          : SwapSimulator.simulateV2Swap(step2, step1.token0.address === tokenIn ? step1.token1.address : step1.token0.address, r1.amountOut);

        const fee = (mid * BigInt(flashLoanPremiumBps)) / BigInt(10_000);
        const profit = r2.amountOut > mid + fee ? r2.amountOut - mid - fee : BigInt(0);

        if (profit > bestProfit) {
          bestProfit = profit;
          bestAmount = mid;
          lo = mid;
        } else {
          hi = mid;
        }
      } catch {
        hi = mid;
      }
    }

    return bestAmount;
  }

  // ── Slippage-adjusted minimum output ──────────────────────────────────────
  static applySlippage(amount: bigint, slippageBps: number): bigint {
    return (amount * BigInt(10_000 - slippageBps)) / BigInt(10_000);
  }

  // ── Convert token amount to human readable ─────────────────────────────────
  static formatAmount(amount: bigint, decimals: number): string {
    return ethers.formatUnits(amount, decimals);
  }

  static parseAmount(amount: string, decimals: number): bigint {
    return ethers.parseUnits(amount, decimals);
  }
}
