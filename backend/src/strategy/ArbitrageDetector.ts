import { EventEmitter } from "events";
import { v4 as uuidv4 } from "uuid";
import {
  PoolState, ArbitrageOpportunity, ArbitrageStrategy,
  SwapStep, TokenInfo, ChainId, BotConfig,
} from "../types";
import { PoolStateManager } from "../data/PoolStateManager";
import { SwapSimulator } from "../simulation/SwapSimulator";
import { DecisionEngine } from "./DecisionEngine";
import { GasOracle } from "../execution/GasOracle";
import { FlashLiquidityChecker } from "../execution/FlashLiquidityChecker";
import logger from "../infrastructure/Logger";

const SRC = "ArbitrageDetector";

// ── Hard filter constants ──────────────────────────────────────────────────────
// Pre-simulation gates — rejecting here costs zero gas and zero RPC calls.

// Minimum price spread (bps) between two pools to bother simulating
const MIN_PRICE_DIFF_BPS = 30;    // 0.3% — must cover flash fee + gas margin

// High-risk tokens need a wider spread because slippage is less predictable
const HIGH_RISK_TOKENS = new Set(["FLOKI", "TWT", "USDD", "RACA", "BAKE"]);
const HIGH_RISK_MIN_BPS = 100;    // 1.0% for tokens with tax/max-tx risk

// Stablecoin addresses (all lowercase) — used for strategy classification
const STABLECOIN_ADDRS = new Set([
  "0x55d398326f99059ff775485246999027b3197955", // BSC USDT
  "0xe9e7cea3dedca5984780bafc599bd69add087d56", // BSC BUSD
  "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", // BSC USDC
  "0x1af3f329e8be154074d8769d1ffa4ee058b1dbc3", // BSC DAI
  "0x14016e85a25aeb13065688cafb43044c2ef86784", // BSC TUSD
  "0xd17479997f34dd9156deef8f95a52d81d265be9c", // BSC USDD
  "0xdac17f958d2ee523a2206206994597c13d831ec7", // ETH USDT
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // ETH USDC
  "0x6b175474e89094c44da98b954eedeac495271d0f", // ETH DAI
  "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", // ARB USDT
  "0xff970a61a04b1ca14834a43f5de4533ebddb5cc8", // ARB USDC
]);

// WBNB / WETH addresses — used for BNB-base-pair strategy detection
const WRAPPED_NATIVE_ADDRS = new Set([
  "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", // WBNB
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", // WETH ETH
  "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", // WETH ARB
]);

// Max pool data age — stale pools fail at execution 90%+ of the time
const MAX_POOL_AGE_MS = 6_000;   // 2 BSC blocks (3s each)

interface TokenPair {
  tokenA: TokenInfo;
  tokenB: TokenInfo;
}

export class ArbitrageDetector extends EventEmitter {
  private scanning = false;
  private readonly chainId: ChainId;
  private ethPriceUsd = 0;
  private activeOpportunities = new Map<string, ArbitrageOpportunity>();
  private readonly honeypotBlacklist = new Set<string>();

  // Throttle scan logs — max 1 per key per interval to avoid flooding
  private readonly _logThrottle = new Map<string, number>();
  private readonly LOG_THROTTLE_MS = 3_000; // 1 per BSC block per key

  private _canLog(key: string): boolean {
    const now = Date.now();
    if ((now - (this._logThrottle.get(key) ?? 0)) < this.LOG_THROTTLE_MS) return false;
    this._logThrottle.set(key, now);
    return true;
  }

  private _poolPrice(pool: PoolState, tokenIn: string): number {
    try {
      const ref = 10n ** 12n;
      const out = pool.sqrtPriceX96
        ? SwapSimulator.simulateV3Swap(pool, tokenIn, ref).amountOut
        : SwapSimulator.simulateV2Swap(pool, tokenIn, ref).amountOut;
      return Number(out) / Number(ref);
    } catch { return 0; }
  }

  constructor(
    chainId: ChainId,
    private poolManager: PoolStateManager,
    private decisionEngine: DecisionEngine,
    private gasOracle: GasOracle,
    private config: BotConfig,
    private flashChecker: FlashLiquidityChecker,
  ) {
    super();
    this.chainId = chainId;

    this.poolManager.on("pool_update", (pool: PoolState) => {
      if (this.scanning) void this._onPoolUpdate(pool);
    });
  }

  setEthPrice(price: number): void { this.ethPriceUsd = price; }
  start(): void { this.scanning = true; logger.info(SRC, `Detector started on chain ${this.chainId}`); }
  stop(): void  { this.scanning = false; }

  // ── Pool update entry point ───────────────────────────────────────────────────
  private async _onPoolUpdate(updatedPool: PoolState): Promise<void> {
    const t0 = updatedPool.token0;
    const t1 = updatedPool.token1;

    // ── Log pool tick (throttled per pool) ───────────────────────────────────
    if (this._canLog(`tick:${updatedPool.address}`)) {
      const price = this._poolPrice(updatedPool, t0.address);
      const siblings = this.poolManager
        .getPoolsByTokenPair(t0.address, t1.address)
        .filter(p => p.address !== updatedPool.address);
      logger.info("Scanner", `TICK ${updatedPool.dex} ${t0.symbol}/${t1.symbol}`, {
        type: "pool_tick",
        chain: this.chainId,
        dex: updatedPool.dex,
        pair: `${t0.symbol}/${t1.symbol}`,
        token0: t0.symbol,
        token1: t1.symbol,
        price: price > 0 ? price.toFixed(6) : "n/a",
        block: updatedPool.blockNumber,
        poolAddr: updatedPool.address.slice(0, 10),
        siblings: siblings.length,
      });
    }

    // 2-pool direct arbitrage: find sibling pools for this pair
    const siblings = this.poolManager
      .getPoolsByTokenPair(t0.address, t1.address)
      .filter(p => p.address !== updatedPool.address);

    for (const sibling of siblings) {
      const pairKey = [updatedPool.address, sibling.address].sort().join(":");

      // ── GATE A: pool data must be fresh ──────────────────────────────────
      const ageMs = Date.now() - Math.min(updatedPool.lastUpdate, sibling.lastUpdate);
      if (ageMs > MAX_POOL_AGE_MS) {
        if (this._canLog(`stale:${pairKey}`)) {
          logger.info("Scanner", `GATE_A STALE ${t0.symbol}/${t1.symbol} ${updatedPool.dex}↔${sibling.dex}`, {
            type: "gate_fail",
            gate: "GATE_A_STALE",
            chain: this.chainId,
            pair: `${t0.symbol}/${t1.symbol}`,
            dex1: updatedPool.dex,
            dex2: sibling.dex,
            ageMs,
            maxAgeMs: MAX_POOL_AGE_MS,
          });
        }
        continue;
      }

      // ── GATE B: minimum price spread (cheap, no simulation) ───────────────
      const diffBps = this._priceDiffBps(updatedPool, sibling, t0.address);

      // Always log spread checks (throttled per pair) — this is the core scan loop
      if (this._canLog(`spread:${pairKey}`)) {
        logger.info("Scanner", `SPREAD ${t0.symbol}/${t1.symbol} ${updatedPool.dex}↔${sibling.dex}`, {
          type: "spread_check",
          chain: this.chainId,
          pair: `${t0.symbol}/${t1.symbol}`,
          dex1: updatedPool.dex,
          dex2: sibling.dex,
          diffBps,
          minBps: MIN_PRICE_DIFF_BPS,
          passed: diffBps >= MIN_PRICE_DIFF_BPS,
        });
      }

      if (diffBps < MIN_PRICE_DIFF_BPS) continue;

      // ── GATE C: high-risk token needs wider spread ────────────────────────
      const isHighRisk = HIGH_RISK_TOKENS.has(t0.symbol) || HIGH_RISK_TOKENS.has(t1.symbol);
      if (isHighRisk && diffBps < HIGH_RISK_MIN_BPS) {
        if (this._canLog(`highrisk:${pairKey}`)) {
          logger.info("Scanner", `GATE_C HIGH_RISK ${t0.symbol}/${t1.symbol} ${diffBps}bps < ${HIGH_RISK_MIN_BPS}bps`, {
            type: "gate_fail",
            gate: "GATE_C_HIGHRISK",
            chain: this.chainId,
            pair: `${t0.symbol}/${t1.symbol}`,
            dex1: updatedPool.dex,
            dex2: sibling.dex,
            diffBps,
            minBps: HIGH_RISK_MIN_BPS,
          });
        }
        continue;
      }

      await this._checkOpportunity(updatedPool, sibling, { tokenA: t0, tokenB: t1 });
    }

    // Triangular: A→B→C→A
    await this._checkTriangular(updatedPool);
  }

  // ── 2-pool direct arbitrage ───────────────────────────────────────────────────
  private async _checkOpportunity(
    poolBuy: PoolState,
    poolSell: PoolState,
    pair: TokenPair,
  ): Promise<void> {
    if (this.ethPriceUsd === 0) return;
    if (this._isHoneypot(pair.tokenA.address) || this._isHoneypot(pair.tokenB.address)) return;

    try {
      // ── GATE D: flash liquidity must exist BEFORE any simulation ──────────
      const flashInfo = this.flashChecker.check(pair.tokenA.address, this.config.minTradeSize);
      if (!flashInfo.available) {
        const flashKey = `flash:${poolBuy.address}:${poolSell.address}`;
        if (this._canLog(flashKey)) {
          logger.info("Scanner", `GATE_D NO_FLASH ${pair.tokenA.symbol} ${poolBuy.dex}→${poolSell.dex}`, {
            type: "gate_fail",
            gate: "GATE_D_NO_FLASH",
            chain: this.chainId,
            pair: `${pair.tokenA.symbol}/${pair.tokenB.symbol}`,
            dex1: poolBuy.dex,
            dex2: poolSell.dex,
            token: pair.tokenA.symbol,
            flashSource: flashInfo.source,
            maxBorrowable: (Number(flashInfo.maxBorrowable) / 1e18).toFixed(4),
          });
        }
        return;
      }

      // ── Simulation start ──────────────────────────────────────────────────
      logger.info("Scanner", `SIM ${pair.tokenA.symbol}/${pair.tokenB.symbol} ${poolBuy.dex}→${poolSell.dex}`, {
        type: "sim_start",
        chain: this.chainId,
        pair: `${pair.tokenA.symbol}/${pair.tokenB.symbol}`,
        dex1: poolBuy.dex,
        dex2: poolSell.dex,
        flashSource: flashInfo.source,
        flashFeeBps: flashInfo.feeBps,
        maxBorrowableEth: (Number(flashInfo.maxBorrowable) / 1e18).toFixed(2),
      });

      const gasEstimate = await this.gasOracle.estimateArbitrageGas(
        2, !!(poolBuy.sqrtPriceX96 || poolSell.sqrtPriceX96)
      );
      const gasCostUsd = gasEstimate.totalCostEth * this.ethPriceUsd;
      this.decisionEngine.setDynamicMinProfit(gasCostUsd);

      // Flash fee adds to repayment cost — use whichever is higher
      const effectivePremiumBps = Math.max(this.config.flashLoanPremiumBps, flashInfo.feeBps);

      // Cap trade size at flash max
      const maxAmount = this._maxTradeSizeForPool(poolBuy, pair.tokenA.address);
      const flashCapped = this._clamp(
        this._clamp(maxAmount, this.config.minTradeSize, this.config.maxTradeSize),
        0n,
        flashInfo.maxBorrowable,
      );

      const optimalAmount = SwapSimulator.findOptimalAmount(
        [poolBuy, poolSell],
        pair.tokenA.address,
        flashCapped,
        effectivePremiumBps,
      );
      if (optimalAmount === 0n) return;

      // Simulate both legs
      const buyResult = poolBuy.sqrtPriceX96
        ? SwapSimulator.simulateV3Swap(poolBuy, pair.tokenA.address, optimalAmount)
        : SwapSimulator.simulateV2Swap(poolBuy, pair.tokenA.address, optimalAmount);

      const intermAddr = pair.tokenA.address.toLowerCase() === poolBuy.token0.address.toLowerCase()
        ? poolBuy.token1.address
        : poolBuy.token0.address;

      const sellResult = poolSell.sqrtPriceX96
        ? SwapSimulator.simulateV3Swap(poolSell, intermAddr, buyResult.amountOut)
        : SwapSimulator.simulateV2Swap(poolSell, intermAddr, buyResult.amountOut);

      const profitCalc = SwapSimulator.calculateNetProfit(
        optimalAmount,
        sellResult.amountOut,
        effectivePremiumBps,
        gasEstimate,
        this.ethPriceUsd,
      );
      if (!profitCalc.isProfitable) return;

      const intermTokenInfo: TokenInfo =
        pair.tokenA.address.toLowerCase() === poolBuy.token0.address.toLowerCase()
          ? poolBuy.token1
          : poolBuy.token0;

      const path: SwapStep[] = [
        {
          dex: poolBuy.dex,
          router: "",
          tokenIn: pair.tokenA,
          tokenOut: intermTokenInfo,
          fee: poolBuy.fee,
          isV3: !!poolBuy.sqrtPriceX96,
          amountIn: optimalAmount,
          expectedAmountOut: buyResult.amountOut,
          minAmountOut: SwapSimulator.applySlippage(buyResult.amountOut, this.config.maxSlippageBps),
          priceImpact: buyResult.priceImpact,
          poolAddress: poolBuy.address,
        },
        {
          dex: poolSell.dex,
          router: "",
          tokenIn: intermTokenInfo,
          tokenOut: pair.tokenA,
          fee: poolSell.fee,
          isV3: !!poolSell.sqrtPriceX96,
          amountIn: buyResult.amountOut,
          expectedAmountOut: sellResult.amountOut,
          minAmountOut: SwapSimulator.applySlippage(sellResult.amountOut, this.config.maxSlippageBps),
          priceImpact: sellResult.priceImpact,
          poolAddress: poolSell.address,
        },
      ];

      const opp: ArbitrageOpportunity = {
        id: uuidv4(),
        chainId: this.chainId,
        strategy: this._classifyStrategy(path),
        tokenIn: pair.tokenA,
        tokenOut: pair.tokenA,
        path,
        flashLoanAmount: optimalAmount,
        expectedProfit: profitCalc.netProfitWei,
        expectedProfitUsd: profitCalc.netProfitUsd,
        gasEstimate: gasEstimate.gasLimit,
        gasCostEth: gasEstimate.totalCostWei,
        netProfitUsd: profitCalc.netProfitUsd,
        estimatedGasUsd: gasCostUsd,
        flashSource: flashInfo.source,
        flashFeeBps: flashInfo.feeBps,
        flashMaxBorrowable: flashInfo.maxBorrowable,
        score: {
          overall: 0, profitScore: 0, liquidityScore: 0,
          slippageScore: 0, gasScore: 0, momentumScore: 0,
          confidenceScore: 0, shouldExecute: false,
        },
        detectedAt: Date.now(),
        blockNumber: Math.max(poolBuy.blockNumber, poolSell.blockNumber),
      };

      opp.score = this.decisionEngine.score(opp, this.ethPriceUsd);
      this.activeOpportunities.set(opp.id, opp);
      this.emit("opportunity", opp);

      if (opp.score.shouldExecute) {
        logger.info(SRC, `EXECUTABLE [${opp.strategy}] ${opp.id.slice(0, 8)}`, {
          profit: `$${opp.netProfitUsd.toFixed(2)}`,
          confidence: (opp.score.confidenceScore * 100).toFixed(1) + "%",
          path: `${pair.tokenA.symbol}→${intermTokenInfo.symbol}→${pair.tokenA.symbol}`,
          dexes: `${poolBuy.dex}→${poolSell.dex}`,
          flash: `${flashInfo.source} (${flashInfo.feeBps}bps)`,
        });
        this.emit("executable_opportunity", opp);
      }
    } catch {
      // Pool state changed during simulation — normal under load
    }
  }

  // ── Triangular arbitrage — A→B→C→A ──────────────────────────────────────────
  private async _checkTriangular(pool: PoolState): Promise<void> {
    if (this.ethPriceUsd === 0) return;

    const tokenA = pool.token0;
    const tokenB = pool.token1;
    if (this._isHoneypot(tokenA.address) || this._isHoneypot(tokenB.address)) return;

    const allPools = this.poolManager.getAllPools();

    const bridgePools = allPools
      .filter(p =>
        p.address !== pool.address &&
        (p.token0.address.toLowerCase() === tokenB.address.toLowerCase() ||
         p.token1.address.toLowerCase() === tokenB.address.toLowerCase())
      )
      .slice(0, 8);

    for (const bridge of bridgePools) {
      const tokenC = bridge.token0.address.toLowerCase() === tokenB.address.toLowerCase()
        ? bridge.token1
        : bridge.token0;

      if (tokenC.address.toLowerCase() === tokenA.address.toLowerCase()) continue;
      if (this._isHoneypot(tokenC.address)) continue;

      const closingPools = allPools.filter(p =>
        p.address !== pool.address &&
        p.address !== bridge.address &&
        ((p.token0.address.toLowerCase() === tokenC.address.toLowerCase() &&
          p.token1.address.toLowerCase() === tokenA.address.toLowerCase()) ||
         (p.token0.address.toLowerCase() === tokenA.address.toLowerCase() &&
          p.token1.address.toLowerCase() === tokenC.address.toLowerCase()))
      );

      for (const closing of closingPools) {
        // GATE A: freshness
        const ageMs = Date.now() - Math.min(pool.lastUpdate, bridge.lastUpdate, closing.lastUpdate);
        if (ageMs > MAX_POOL_AGE_MS) continue;

        try {
          // GATE D: flash liquidity
          const flashInfo = this.flashChecker.check(tokenA.address, this.config.minTradeSize);
          if (!flashInfo.available) continue;

          // Log triangular sim attempt
          logger.info("Scanner", `TRI ${tokenA.symbol}→${tokenB.symbol}→${tokenC.symbol}→${tokenA.symbol}`, {
            type: "tri_scan",
            chain: this.chainId,
            pair: `${tokenA.symbol}/${tokenB.symbol}/${tokenC.symbol}`,
            dex1: pool.dex,
            dex2: bridge.dex,
            dex3: closing.dex,
            flashSource: flashInfo.source,
          });

          const effectivePremiumBps = Math.max(this.config.flashLoanPremiumBps, flashInfo.feeBps);

          // Quick pre-check at minTradeSize
          const testAmt = this.config.minTradeSize;
          const r1 = pool.sqrtPriceX96
            ? SwapSimulator.simulateV3Swap(pool, tokenA.address, testAmt)
            : SwapSimulator.simulateV2Swap(pool, tokenA.address, testAmt);
          const r2 = bridge.sqrtPriceX96
            ? SwapSimulator.simulateV3Swap(bridge, tokenB.address, r1.amountOut)
            : SwapSimulator.simulateV2Swap(bridge, tokenB.address, r1.amountOut);
          const r3 = closing.sqrtPriceX96
            ? SwapSimulator.simulateV3Swap(closing, tokenC.address, r2.amountOut)
            : SwapSimulator.simulateV2Swap(closing, tokenC.address, r2.amountOut);

          const flashFee = (testAmt * BigInt(effectivePremiumBps)) / 10_000n;
          if (r3.amountOut <= testAmt + flashFee) continue;

          // Full run: estimate gas, find optimal amount
          const gasEstimate = await this.gasOracle.estimateArbitrageGas(
            3,
            !!(pool.sqrtPriceX96 || bridge.sqrtPriceX96 || closing.sqrtPriceX96)
          );
          const gasCostUsd = gasEstimate.totalCostEth * this.ethPriceUsd;
          this.decisionEngine.setDynamicMinProfit(gasCostUsd);

          const maxAmount = this._maxTradeSizeForPool(pool, tokenA.address);
          const cappedMax = this._clamp(
            this._clamp(maxAmount, this.config.minTradeSize, this.config.maxTradeSize),
            0n,
            flashInfo.maxBorrowable,
          );

          const optimalAmount = this._findTriangularOptimal(
            pool, bridge, closing,
            tokenA.address, tokenB.address, tokenC.address,
            cappedMax, effectivePremiumBps,
          );
          if (optimalAmount === 0n) continue;

          const leg1 = pool.sqrtPriceX96
            ? SwapSimulator.simulateV3Swap(pool, tokenA.address, optimalAmount)
            : SwapSimulator.simulateV2Swap(pool, tokenA.address, optimalAmount);
          const leg2 = bridge.sqrtPriceX96
            ? SwapSimulator.simulateV3Swap(bridge, tokenB.address, leg1.amountOut)
            : SwapSimulator.simulateV2Swap(bridge, tokenB.address, leg1.amountOut);
          const leg3 = closing.sqrtPriceX96
            ? SwapSimulator.simulateV3Swap(closing, tokenC.address, leg2.amountOut)
            : SwapSimulator.simulateV2Swap(closing, tokenC.address, leg2.amountOut);

          const profitCalc = SwapSimulator.calculateNetProfit(
            optimalAmount,
            leg3.amountOut,
            effectivePremiumBps,
            gasEstimate,
            this.ethPriceUsd,
          );
          if (!profitCalc.isProfitable) continue;

          const path: SwapStep[] = [
            {
              dex: pool.dex, router: "",
              tokenIn: tokenA, tokenOut: tokenB,
              fee: pool.fee, isV3: !!pool.sqrtPriceX96,
              amountIn: optimalAmount, expectedAmountOut: leg1.amountOut,
              minAmountOut: SwapSimulator.applySlippage(leg1.amountOut, this.config.maxSlippageBps),
              priceImpact: leg1.priceImpact, poolAddress: pool.address,
            },
            {
              dex: bridge.dex, router: "",
              tokenIn: tokenB, tokenOut: tokenC,
              fee: bridge.fee, isV3: !!bridge.sqrtPriceX96,
              amountIn: leg1.amountOut, expectedAmountOut: leg2.amountOut,
              minAmountOut: SwapSimulator.applySlippage(leg2.amountOut, this.config.maxSlippageBps),
              priceImpact: leg2.priceImpact, poolAddress: bridge.address,
            },
            {
              dex: closing.dex, router: "",
              tokenIn: tokenC, tokenOut: tokenA,
              fee: closing.fee, isV3: !!closing.sqrtPriceX96,
              amountIn: leg2.amountOut, expectedAmountOut: leg3.amountOut,
              minAmountOut: SwapSimulator.applySlippage(leg3.amountOut, this.config.maxSlippageBps),
              priceImpact: leg3.priceImpact, poolAddress: closing.address,
            },
          ];

          const opp: ArbitrageOpportunity = {
            id: uuidv4(),
            chainId: this.chainId,
            strategy: "triangular",
            tokenIn: tokenA,
            tokenOut: tokenA,
            path,
            flashLoanAmount: optimalAmount,
            expectedProfit: profitCalc.netProfitWei,
            expectedProfitUsd: profitCalc.netProfitUsd,
            gasEstimate: gasEstimate.gasLimit,
            gasCostEth: gasEstimate.totalCostWei,
            netProfitUsd: profitCalc.netProfitUsd,
            estimatedGasUsd: gasCostUsd,
            flashSource: flashInfo.source,
            flashFeeBps: flashInfo.feeBps,
            flashMaxBorrowable: flashInfo.maxBorrowable,
            score: {
              overall: 0, profitScore: 0, liquidityScore: 0,
              slippageScore: 0, gasScore: 0, momentumScore: 0,
              confidenceScore: 0, shouldExecute: false,
            },
            detectedAt: Date.now(),
            blockNumber: Math.max(pool.blockNumber, bridge.blockNumber, closing.blockNumber),
          };

          opp.score = this.decisionEngine.score(opp, this.ethPriceUsd);
          this.activeOpportunities.set(opp.id, opp);
          this.emit("opportunity", opp);

          if (opp.score.shouldExecute) {
            logger.info(SRC, `EXECUTABLE [triangular] ${opp.id.slice(0, 8)}`, {
              profit: `$${opp.netProfitUsd.toFixed(2)}`,
              path: `${tokenA.symbol}→${tokenB.symbol}→${tokenC.symbol}→${tokenA.symbol}`,
              dexes: `${pool.dex}→${bridge.dex}→${closing.dex}`,
            });
            this.emit("executable_opportunity", opp);
          }
        } catch {
          // Safe to ignore — pool state changed
        }
      }
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────────

  private _findTriangularOptimal(
    p1: PoolState, p2: PoolState, p3: PoolState,
    tokenA: string, tokenB: string, tokenC: string,
    maxAmount: bigint, flashPremiumBps: number,
  ): bigint {
    let lo = 0n;
    let hi = maxAmount;
    let bestAmount = 0n;
    let bestProfit = 0n;

    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2n;
      if (mid === 0n) break;
      try {
        const r1 = p1.sqrtPriceX96
          ? SwapSimulator.simulateV3Swap(p1, tokenA, mid)
          : SwapSimulator.simulateV2Swap(p1, tokenA, mid);
        const r2 = p2.sqrtPriceX96
          ? SwapSimulator.simulateV3Swap(p2, tokenB, r1.amountOut)
          : SwapSimulator.simulateV2Swap(p2, tokenB, r1.amountOut);
        const r3 = p3.sqrtPriceX96
          ? SwapSimulator.simulateV3Swap(p3, tokenC, r2.amountOut)
          : SwapSimulator.simulateV2Swap(p3, tokenC, r2.amountOut);

        const fee = (mid * BigInt(flashPremiumBps)) / 10_000n;
        const profit = r3.amountOut > mid + fee ? r3.amountOut - mid - fee : 0n;
        if (profit > bestProfit) { bestProfit = profit; bestAmount = mid; lo = mid; }
        else hi = mid;
      } catch { hi = mid; }
    }
    return bestAmount;
  }

  private _priceDiffBps(poolA: PoolState, poolB: PoolState, tokenIn: string): number {
    try {
      const ref = 10n ** 12n;
      const outA = poolA.sqrtPriceX96
        ? SwapSimulator.simulateV3Swap(poolA, tokenIn, ref).amountOut
        : SwapSimulator.simulateV2Swap(poolA, tokenIn, ref).amountOut;
      const outB = poolB.sqrtPriceX96
        ? SwapSimulator.simulateV3Swap(poolB, tokenIn, ref).amountOut
        : SwapSimulator.simulateV2Swap(poolB, tokenIn, ref).amountOut;
      if (outA === 0n || outB === 0n) return 0;
      const max = outA > outB ? outA : outB;
      const min = outA < outB ? outA : outB;
      return Number(((max - min) * 10_000n) / min);
    } catch { return 0; }
  }

  private _maxTradeSizeForPool(pool: PoolState, tokenIn: string): bigint {
    if (pool.sqrtPriceX96 && pool.liquidity) return pool.liquidity / 20n;
    const reserve = pool.token0.address.toLowerCase() === tokenIn.toLowerCase()
      ? pool.reserve0 : pool.reserve1;
    return reserve / 10n;
  }

  private _clamp(value: bigint, min: bigint, max: bigint): bigint {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  private _isHoneypot(addr: string): boolean {
    return this.honeypotBlacklist.has(addr.toLowerCase());
  }

  private _classifyStrategy(path: SwapStep[]): ArbitrageStrategy {
    if (path.length >= 3) return "triangular";
    const inAddr  = path[0].tokenIn.address.toLowerCase();
    const outAddr = path[path.length - 1].tokenOut.address.toLowerCase();
    if (STABLECOIN_ADDRS.has(inAddr) && STABLECOIN_ADDRS.has(outAddr)) return "stablecoin_imbalance";
    if (WRAPPED_NATIVE_ADDRS.has(inAddr) || WRAPPED_NATIVE_ADDRS.has(outAddr) ||
        path.some(s => WRAPPED_NATIVE_ADDRS.has(s.tokenIn.address.toLowerCase()) ||
                       WRAPPED_NATIVE_ADDRS.has(s.tokenOut.address.toLowerCase()))) {
      return "bnb_base_pair";
    }
    return "bnb_base_pair";
  }

  // ── Public API ─────────────────────────────────────────────────────────────────
  flagHoneypot(tokenAddress: string): void {
    this.honeypotBlacklist.add(tokenAddress.toLowerCase());
    logger.warn(SRC, `Token flagged as honeypot: ${tokenAddress}`);
  }

  updateConfig(config: BotConfig): void { this.config = config; }

  getActiveOpportunities(): ArbitrageOpportunity[] {
    const now = Date.now();
    for (const [id, opp] of this.activeOpportunities) {
      if (now - opp.detectedAt > this.config.opportunityTTLMs * 3) {
        this.activeOpportunities.delete(id);
      }
    }
    return Array.from(this.activeOpportunities.values())
      .sort((a, b) => b.netProfitUsd - a.netProfitUsd);
  }
}
