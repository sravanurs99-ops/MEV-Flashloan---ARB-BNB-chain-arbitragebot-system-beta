"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DecisionEngine = void 0;
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "DecisionEngine";
const DEFAULT_WEIGHTS = {
    profit: 0.35,
    liquidity: 0.25,
    slippage: 0.20,
    gas: 0.10,
    momentum: 0.10,
};
class DecisionEngine {
    config;
    weights;
    momentumHistory = new Map();
    MOMENTUM_WINDOW = 20;
    MOMENTUM_PERIOD_MS = 30_000; // 30 s
    // Dynamic threshold: updated every time a gas estimate is available
    dynamicMinProfitUsd = 0;
    constructor(config, weights = {}) {
        this.config = config;
        this.weights = { ...DEFAULT_WEIGHTS, ...weights };
    }
    /** Called by ArbitrageDetector after each gas estimate */
    setDynamicMinProfit(gasCostUsd) {
        const dynamic = gasCostUsd * this.config.gasProfitMultiplier;
        // Take the higher of static config floor and dynamic gas-based floor
        this.dynamicMinProfitUsd = Math.max(this.config.minProfitUsd, dynamic);
    }
    getDynamicMinProfit() {
        return this.dynamicMinProfitUsd > 0 ? this.dynamicMinProfitUsd : this.config.minProfitUsd;
    }
    // ── Primary scoring entry point ────────────────────────────────────────────
    score(opportunity, ethPriceUsd) {
        const profitScore = this._scoreProfitability(opportunity, ethPriceUsd);
        const liquidityScore = this._scoreLiquidity(opportunity);
        const slippageScore = this._scoreSlippage(opportunity);
        const gasScore = this._scoreGasEfficiency(opportunity, ethPriceUsd);
        const momentumScore = this._scoreMomentum(opportunity);
        const overall = profitScore * this.weights.profit +
            liquidityScore * this.weights.liquidity +
            slippageScore * this.weights.slippage +
            gasScore * this.weights.gas +
            momentumScore * this.weights.momentum;
        // Confidence = weighted geometric mean (more conservative than arithmetic)
        const confidenceScore = Math.pow(profitScore * liquidityScore * slippageScore * gasScore, 0.25);
        const { shouldExecute, rejectReason } = this._shouldExecute(opportunity, overall, confidenceScore, profitScore, liquidityScore, slippageScore);
        Logger_1.default.debug(SRC, `Scored opportunity ${opportunity.id}`, {
            overall: overall.toFixed(3),
            confidence: confidenceScore.toFixed(3),
            profitUsd: opportunity.netProfitUsd.toFixed(2),
            shouldExecute,
            rejectReason,
        });
        return {
            overall,
            profitScore,
            liquidityScore,
            slippageScore,
            gasScore,
            momentumScore,
            confidenceScore,
            shouldExecute,
            rejectReason,
        };
    }
    // ── Individual scorers ────────────────────────────────────────────────────
    _scoreProfitability(opp, ethPrice) {
        const profit = opp.netProfitUsd;
        if (profit <= 0)
            return 0;
        const gasCostUsd = (Number(opp.gasCostEth) / 1e18) * ethPrice;
        // Update dynamic threshold on every score call
        if (gasCostUsd > 0)
            this.setDynamicMinProfit(gasCostUsd);
        // Sigmoid curve anchored to dynamic minimum, not the static config floor
        const min = this.getDynamicMinProfit();
        const x = profit / min;
        const sigmoid = 1 / (1 + Math.exp(-2 * (x - 1.5)));
        return Math.min(sigmoid * 1.2, 1);
    }
    _scoreLiquidity(opp) {
        const tradeSize = Number(opp.flashLoanAmount) / 1e18;
        let liquidityScore = 1;
        for (const step of opp.path) {
            if (!step.poolAddress)
                continue;
            // Use price impact as liquidity proxy: lower impact = higher liquidity
            // priceImpact of 0% → score 1, 1% → score 0.8, 5% → score 0.3
            const impactScore = Math.exp(-step.priceImpact * 20);
            liquidityScore = Math.min(liquidityScore, impactScore);
        }
        return Math.max(liquidityScore, 0);
    }
    _scoreSlippage(opp) {
        let maxImpact = 0;
        for (const step of opp.path) {
            maxImpact = Math.max(maxImpact, step.priceImpact);
        }
        const maxSlippage = this.config.maxSlippageBps / 10_000;
        if (maxImpact >= maxSlippage)
            return 0;
        // Linear decay from 1 (0% impact) to 0 (at maxSlippage)
        return 1 - maxImpact / maxSlippage;
    }
    _scoreGasEfficiency(opp, ethPrice) {
        const gasCostUsd = (Number(opp.gasCostEth) / 1e18) * ethPrice;
        const profit = opp.netProfitUsd; // use NET (already deducting gas)
        if (gasCostUsd <= 0 || profit <= 0)
            return 0;
        // Score against the multiplier requirement:
        // at exactly N×gas → score 0.5, at 2N×gas → score ~0.9, below N×gas → 0
        const ratio = profit / (gasCostUsd * this.config.gasProfitMultiplier);
        if (ratio < 1)
            return 0; // below required multiplier
        return Math.min(1 - Math.exp(-ratio + 1), 1);
    }
    _scoreMomentum(opp) {
        if (opp.path.length === 0)
            return 0.5;
        const poolAddr = opp.path[0].poolAddress;
        const history = this.momentumHistory.get(poolAddr);
        if (!history || history.prices.length < 3)
            return 0.5;
        const prices = history.prices;
        const n = prices.length;
        // Simple momentum: compare recent average vs older average
        const half = Math.floor(n / 2);
        const recentAvg = prices.slice(n - half).reduce((a, b) => a + b, 0) / half;
        const olderAvg = prices.slice(0, half).reduce((a, b) => a + b, 0) / half;
        if (olderAvg === 0)
            return 0.5;
        const momentum = (recentAvg - olderAvg) / olderAvg;
        // Normalise to 0–1: strong positive momentum → 0.9, mean-reverting → 0.6
        const score = 0.5 + Math.tanh(momentum * 50) * 0.4;
        return Math.max(0, Math.min(1, score));
    }
    // ── Execution gate ─────────────────────────────────────────────────────────
    _shouldExecute(opp, overall, confidence, profitScore, liquidityScore, slippageScore) {
        if (!this.config.autoTradeEnabled) {
            return { shouldExecute: false, rejectReason: "AUTO_TRADE_DISABLED" };
        }
        // Use the HIGHER of static config minimum and dynamic gas-based minimum
        const effectiveMin = this.getDynamicMinProfit();
        if (opp.netProfitUsd < effectiveMin) {
            return { shouldExecute: false, rejectReason: `PROFIT_BELOW_MIN ($${opp.netProfitUsd.toFixed(2)} < $${effectiveMin.toFixed(2)} dynamic floor)` };
        }
        if (confidence < this.config.minConfidence) {
            return { shouldExecute: false, rejectReason: `CONFIDENCE_LOW (${confidence.toFixed(3)} < ${this.config.minConfidence})` };
        }
        if (overall < 0.55) {
            return { shouldExecute: false, rejectReason: `SCORE_LOW (${overall.toFixed(3)} < 0.55)` };
        }
        if (liquidityScore < 0.3) {
            return { shouldExecute: false, rejectReason: "INSUFFICIENT_LIQUIDITY" };
        }
        if (slippageScore < 0.2) {
            return { shouldExecute: false, rejectReason: "SLIPPAGE_TOO_HIGH" };
        }
        if (opp.flashLoanAmount > this.config.maxTradeSize) {
            return { shouldExecute: false, rejectReason: "TRADE_SIZE_EXCEEDS_MAX" };
        }
        if (opp.flashLoanAmount < this.config.minTradeSize) {
            return { shouldExecute: false, rejectReason: "TRADE_SIZE_BELOW_MIN" };
        }
        const age = Date.now() - opp.detectedAt;
        if (age > this.config.opportunityTTLMs) {
            return { shouldExecute: false, rejectReason: `OPPORTUNITY_EXPIRED (${age}ms)` };
        }
        return { shouldExecute: true };
    }
    // ── Momentum updates ──────────────────────────────────────────────────────
    recordPrice(poolAddress, price) {
        let state = this.momentumHistory.get(poolAddress);
        if (!state) {
            state = { prices: [], timestamps: [] };
            this.momentumHistory.set(poolAddress, state);
        }
        const now = Date.now();
        state.prices.push(price);
        state.timestamps.push(now);
        // Prune old data
        while (state.timestamps.length > this.MOMENTUM_WINDOW ||
            (state.timestamps.length > 0 && now - state.timestamps[0] > this.MOMENTUM_PERIOD_MS)) {
            state.prices.shift();
            state.timestamps.shift();
        }
    }
    updateWeights(weights) {
        const updated = { ...this.weights, ...weights };
        const total = Object.values(updated).reduce((a, b) => a + b, 0);
        // Normalise so weights sum to 1
        Object.keys(updated).forEach(k => {
            updated[k] = updated[k] / total;
        });
        this.weights = updated;
        Logger_1.default.info(SRC, "Scoring weights updated", this.weights);
    }
}
exports.DecisionEngine = DecisionEngine;
//# sourceMappingURL=DecisionEngine.js.map