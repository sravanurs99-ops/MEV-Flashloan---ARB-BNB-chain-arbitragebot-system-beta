"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ArbitrageDetector = void 0;
const events_1 = require("events");
const uuid_1 = require("uuid");
const SwapSimulator_1 = require("../simulation/SwapSimulator");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "ArbitrageDetector";
// Minimum price difference (bps) to consider checking an opportunity
const MIN_PRICE_DIFF_BPS = 15;
class ArbitrageDetector extends events_1.EventEmitter {
    poolManager;
    decisionEngine;
    gasOracle;
    config;
    scanning = false;
    chainId;
    ethPriceUsd = 0;
    activeOpportunities = new Map();
    antihoneypotBlacklist = new Set();
    constructor(chainId, poolManager, decisionEngine, gasOracle, config) {
        super();
        this.poolManager = poolManager;
        this.decisionEngine = decisionEngine;
        this.gasOracle = gasOracle;
        this.config = config;
        this.chainId = chainId;
        // React to every pool update in real time
        this.poolManager.on("pool_update", (pool) => {
            if (this.scanning)
                this._onPoolUpdate(pool);
        });
    }
    setEthPrice(price) {
        this.ethPriceUsd = price;
    }
    start() {
        this.scanning = true;
        Logger_1.default.info(SRC, `Arbitrage detector started on chain ${this.chainId}`);
    }
    stop() {
        this.scanning = false;
    }
    // ── Pool update handler ─────────────────────────────────────────────────────
    async _onPoolUpdate(updatedPool) {
        const t0 = updatedPool.token0;
        const t1 = updatedPool.token1;
        // Find all other pools trading the same pair
        const siblingPools = this.poolManager
            .getPoolsByTokenPair(t0.address, t1.address)
            .filter(p => p.address !== updatedPool.address);
        for (const sibling of siblingPools) {
            // Fast price diff check before full simulation
            const diffBps = this._getPriceDiffBps(updatedPool, sibling, t0.address);
            if (diffBps < MIN_PRICE_DIFF_BPS)
                continue;
            await this._checkOpportunity(updatedPool, sibling, { tokenA: t0, tokenB: t1 });
        }
        // Also check multi-hop (A→B→C→A triangular)
        await this._checkTriangular(updatedPool);
    }
    // ── 2-pool direct arbitrage ─────────────────────────────────────────────────
    async _checkOpportunity(poolBuy, poolSell, pair) {
        if (this.ethPriceUsd === 0)
            return;
        try {
            const gasEstimate = await this.gasOracle.estimateArbitrageGas(2);
            // Find optimal trade size using binary search
            const maxAmount = this._calcMaxTradeSizeForPool(poolBuy, pair.tokenA.address);
            const optimalAmount = SwapSimulator_1.SwapSimulator.findOptimalAmount([poolBuy, poolSell], pair.tokenA.address, this._clamp(maxAmount, this.config.minTradeSize, this.config.maxTradeSize), this.config.flashLoanPremiumBps);
            if (optimalAmount === BigInt(0))
                return;
            // Simulate buy leg
            const buyResult = poolBuy.sqrtPriceX96
                ? SwapSimulator_1.SwapSimulator.simulateV3Swap(poolBuy, pair.tokenA.address, optimalAmount)
                : SwapSimulator_1.SwapSimulator.simulateV2Swap(poolBuy, pair.tokenA.address, optimalAmount);
            // Simulate sell leg (tokenB → tokenA)
            const intermediateToken = pair.tokenA.address.toLowerCase() === poolBuy.token0.address.toLowerCase()
                ? poolBuy.token1.address
                : poolBuy.token0.address;
            const sellResult = poolSell.sqrtPriceX96
                ? SwapSimulator_1.SwapSimulator.simulateV3Swap(poolSell, intermediateToken, buyResult.amountOut)
                : SwapSimulator_1.SwapSimulator.simulateV2Swap(poolSell, intermediateToken, buyResult.amountOut);
            const profitCalc = SwapSimulator_1.SwapSimulator.calculateNetProfit(optimalAmount, sellResult.amountOut, this.config.flashLoanPremiumBps, gasEstimate, this.ethPriceUsd);
            if (!profitCalc.isProfitable)
                return;
            // Anti-honeypot check
            if (this._isHoneypot(pair.tokenA.address) || this._isHoneypot(pair.tokenB.address))
                return;
            // Build opportunity object
            const intermTokenInfo = pair.tokenA.address === poolBuy.token0.address
                ? poolBuy.token1
                : poolBuy.token0;
            const path = [
                {
                    dex: poolBuy.dex,
                    router: "", // filled by executor
                    tokenIn: pair.tokenA,
                    tokenOut: intermTokenInfo,
                    fee: poolBuy.fee,
                    isV3: !!poolBuy.sqrtPriceX96,
                    amountIn: optimalAmount,
                    expectedAmountOut: buyResult.amountOut,
                    minAmountOut: SwapSimulator_1.SwapSimulator.applySlippage(buyResult.amountOut, this.config.maxSlippageBps),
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
                    minAmountOut: SwapSimulator_1.SwapSimulator.applySlippage(sellResult.amountOut, this.config.maxSlippageBps),
                    priceImpact: sellResult.priceImpact,
                    poolAddress: poolSell.address,
                },
            ];
            const opp = {
                id: (0, uuid_1.v4)(),
                chainId: this.chainId,
                tokenIn: pair.tokenA,
                tokenOut: pair.tokenA,
                path,
                flashLoanAmount: optimalAmount,
                expectedProfit: profitCalc.netProfitWei,
                expectedProfitUsd: profitCalc.netProfitUsd,
                gasEstimate: gasEstimate.gasLimit,
                gasCostEth: gasEstimate.totalCostWei,
                netProfitUsd: profitCalc.netProfitUsd,
                score: {
                    overall: 0, profitScore: 0, liquidityScore: 0,
                    slippageScore: 0, gasScore: 0, momentumScore: 0,
                    confidenceScore: 0, shouldExecute: false,
                },
                detectedAt: Date.now(),
                blockNumber: Math.max(poolBuy.blockNumber, poolSell.blockNumber),
            };
            // Score it
            opp.score = this.decisionEngine.score(opp, this.ethPriceUsd);
            this.activeOpportunities.set(opp.id, opp);
            this.emit("opportunity", opp);
            if (opp.score.shouldExecute) {
                Logger_1.default.info(SRC, `EXECUTABLE opportunity: ${opp.id}`, {
                    profit: `$${opp.netProfitUsd.toFixed(2)}`,
                    confidence: opp.score.confidenceScore.toFixed(3),
                    path: `${pair.tokenA.symbol} → ${intermTokenInfo.symbol} → ${pair.tokenA.symbol}`,
                    dexes: `${poolBuy.dex} → ${poolSell.dex}`,
                });
                this.emit("executable_opportunity", opp);
            }
        }
        catch (err) {
            // Pool state changed during simulation — normal
        }
    }
    // ── Triangular arbitrage ────────────────────────────────────────────────────
    async _checkTriangular(pool) {
        // A→B via pool1, B→C via pool2, C→A via pool3
        // For now: find shared-token bridges
        const allPools = this.poolManager.getAllPools();
        const tokenA = pool.token0;
        const tokenB = pool.token1;
        // Find pools with tokenB that have a third token
        const bridgePools = allPools.filter(p => p.address !== pool.address &&
            (p.token0.address === tokenB.address || p.token1.address === tokenB.address)).slice(0, 5); // Limit search breadth
        for (const bridge of bridgePools) {
            const tokenC = bridge.token0.address === tokenB.address ? bridge.token1 : bridge.token0;
            if (tokenC.address === tokenA.address)
                continue; // Already a direct pair
            // Find closing pool C→A
            const closingPools = allPools.filter(p => p.address !== pool.address &&
                p.address !== bridge.address &&
                ((p.token0.address === tokenC.address && p.token1.address === tokenA.address) ||
                    (p.token0.address === tokenA.address && p.token1.address === tokenC.address)));
            for (const closing of closingPools) {
                // Quick profitability pre-check (no full simulation yet)
                try {
                    const testAmount = this.config.minTradeSize;
                    const r1 = pool.sqrtPriceX96
                        ? SwapSimulator_1.SwapSimulator.simulateV3Swap(pool, tokenA.address, testAmount)
                        : SwapSimulator_1.SwapSimulator.simulateV2Swap(pool, tokenA.address, testAmount);
                    const r2 = bridge.sqrtPriceX96
                        ? SwapSimulator_1.SwapSimulator.simulateV3Swap(bridge, tokenB.address, r1.amountOut)
                        : SwapSimulator_1.SwapSimulator.simulateV2Swap(bridge, tokenB.address, r1.amountOut);
                    const r3 = closing.sqrtPriceX96
                        ? SwapSimulator_1.SwapSimulator.simulateV3Swap(closing, tokenC.address, r2.amountOut)
                        : SwapSimulator_1.SwapSimulator.simulateV2Swap(closing, tokenC.address, r2.amountOut);
                    const flashFee = (testAmount * BigInt(this.config.flashLoanPremiumBps)) / BigInt(10_000);
                    if (r3.amountOut > testAmount + flashFee) {
                        // Worth a detailed scan — emit for full processing
                        Logger_1.default.debug(SRC, `Triangular opportunity hint: ${tokenA.symbol}→${tokenB.symbol}→${tokenC.symbol}→${tokenA.symbol}`);
                    }
                }
                catch { }
            }
        }
    }
    // ── Helpers ────────────────────────────────────────────────────────────────
    _getPriceDiffBps(poolA, poolB, tokenIn) {
        try {
            const ref = BigInt(1e12); // 1 unit in 12-decimal precision
            const outA = poolA.sqrtPriceX96
                ? SwapSimulator_1.SwapSimulator.simulateV3Swap(poolA, tokenIn, ref).amountOut
                : SwapSimulator_1.SwapSimulator.simulateV2Swap(poolA, tokenIn, ref).amountOut;
            const outB = poolB.sqrtPriceX96
                ? SwapSimulator_1.SwapSimulator.simulateV3Swap(poolB, tokenIn, ref).amountOut
                : SwapSimulator_1.SwapSimulator.simulateV2Swap(poolB, tokenIn, ref).amountOut;
            if (outA === BigInt(0) || outB === BigInt(0))
                return 0;
            const max = outA > outB ? outA : outB;
            const min = outA < outB ? outA : outB;
            return Number(((max - min) * BigInt(10_000)) / min);
        }
        catch {
            return 0;
        }
    }
    _calcMaxTradeSizeForPool(pool, tokenIn) {
        if (pool.sqrtPriceX96 && pool.liquidity) {
            // For V3, cap at 5% of liquidity depth approximation
            return pool.liquidity / BigInt(20);
        }
        // For V2, cap at 10% of the tokenIn reserve
        const reserve = pool.token0.address.toLowerCase() === tokenIn.toLowerCase()
            ? pool.reserve0
            : pool.reserve1;
        return reserve / BigInt(10);
    }
    _clamp(value, min, max) {
        if (value < min)
            return min;
        if (value > max)
            return max;
        return value;
    }
    _isHoneypot(tokenAddress) {
        return this.antihoneypotBlacklist.has(tokenAddress.toLowerCase());
    }
    // Called externally after detecting a rug/honeypot
    flagHoneypot(tokenAddress) {
        this.antihoneypotBlacklist.add(tokenAddress.toLowerCase());
        Logger_1.default.warn(SRC, `Token flagged as honeypot: ${tokenAddress}`);
    }
    updateConfig(config) {
        this.config = config;
    }
    getActiveOpportunities() {
        // Prune stale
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
exports.ArbitrageDetector = ArbitrageDetector;
//# sourceMappingURL=ArbitrageDetector.js.map