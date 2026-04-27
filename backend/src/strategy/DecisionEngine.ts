import { ArbitrageOpportunity, DecisionScore, BotConfig } from "../types";
import logger from "../infrastructure/Logger";

const SRC = "DecisionEngine";

interface ScoringWeights {
  profit:    number; // 0.35
  liquidity: number; // 0.25
  slippage:  number; // 0.20
  gas:       number; // 0.10
  momentum:  number; // 0.10
}

const DEFAULT_WEIGHTS: ScoringWeights = {
  profit:    0.35,
  liquidity: 0.25,
  slippage:  0.20,
  gas:       0.10,
  momentum:  0.10,
};

// ── Hard execution gates ───────────────────────────────────────────────────────
// These are checked in _shouldExecute(). A single failure = no execution.
const HARD_GATES = {
  // Per-hop slippage ceiling — 0.5% per leg. If any leg exceeds this the
  // simulation output is unreliable (concentrated liquidity tick-crossing).
  MAX_HOP_SLIPPAGE: 0.005,

  // Opportunity max age — same as MAX_POOL_AGE_MS in ArbitrageDetector.
  // Belt-and-suspenders: the detector already filters but DecisionEngine
  // is the last line before actual execution.
  MAX_AGE_MS: 6_000,
} as const;

// Rolling price-momentum history per pool
type MomentumState = {
  prices: number[];
  timestamps: number[];
};

export class DecisionEngine {
  private weights: ScoringWeights;
  private momentumHistory = new Map<string, MomentumState>();
  private readonly MOMENTUM_WINDOW = 20;
  private readonly MOMENTUM_PERIOD_MS = 30_000; // 30 s
  // Dynamic threshold: updated every time a gas estimate is available
  private dynamicMinProfitUsd = 0;

  constructor(
    private config: BotConfig,
    weights: Partial<ScoringWeights> = {}
  ) {
    this.weights = { ...DEFAULT_WEIGHTS, ...weights };
  }

  /** Called by ArbitrageDetector after each gas estimate */
  setDynamicMinProfit(gasCostUsd: number): void {
    const dynamic = gasCostUsd * this.config.gasProfitMultiplier;
    // Take the higher of static config floor and dynamic gas-based floor
    this.dynamicMinProfitUsd = Math.max(this.config.minProfitUsd, dynamic);
  }

  getDynamicMinProfit(): number {
    return this.dynamicMinProfitUsd > 0 ? this.dynamicMinProfitUsd : this.config.minProfitUsd;
  }

  // ── Primary scoring entry point ────────────────────────────────────────────
  score(opportunity: ArbitrageOpportunity, ethPriceUsd: number): DecisionScore {
    const profitScore    = this._scoreProfitability(opportunity, ethPriceUsd);
    const liquidityScore = this._scoreLiquidity(opportunity);
    const slippageScore  = this._scoreSlippage(opportunity);
    const gasScore       = this._scoreGasEfficiency(opportunity, ethPriceUsd);
    const momentumScore  = this._scoreMomentum(opportunity);

    const overall =
      profitScore    * this.weights.profit    +
      liquidityScore * this.weights.liquidity +
      slippageScore  * this.weights.slippage  +
      gasScore       * this.weights.gas       +
      momentumScore  * this.weights.momentum;

    // Confidence = weighted geometric mean (more conservative than arithmetic)
    const confidenceScore = Math.pow(
      profitScore * liquidityScore * slippageScore * gasScore,
      0.25
    );

    const HIGH_RISK_SET = new Set(["FLOKI", "TWT", "USDD", "RACA", "BAKE"]);
    const isHighRisk = opportunity.path.some(step =>
      HIGH_RISK_SET.has(step.tokenIn.symbol) || HIGH_RISK_SET.has(step.tokenOut.symbol)
    );
    const maxHopSlippage = opportunity.path.length > 0
      ? Math.max(...opportunity.path.map(s => s.priceImpact))
      : 0;

    const { shouldExecute, rejectReason } = this._shouldExecute(
      opportunity, overall, confidenceScore, profitScore, liquidityScore, slippageScore
    );

    // Log every scored opportunity at INFO — visible in the Live Logs panel
    const route = opportunity.path.map(s => `${s.tokenIn.symbol}>${s.tokenOut.symbol}@${s.dex}`).join(" ");
    logger.info(SRC, `[${opportunity.id.slice(0, 8)}] ${route}`, {
      chain:        opportunity.chainId,
      netProfitUsd: opportunity.netProfitUsd.toFixed(4),
      overall:      overall.toFixed(3),
      confidence:   (confidenceScore * 100).toFixed(1) + "%",
      P: profitScore.toFixed(2), L: liquidityScore.toFixed(2),
      S: slippageScore.toFixed(2), G: gasScore.toFixed(2),
      maxHopSlippage: (maxHopSlippage * 100).toFixed(4) + "%",
      highRisk:     isHighRisk,
      exec:         shouldExecute,
      reason:       rejectReason ?? "ok",
      strategy:     opportunity.strategy ?? "unknown",
      flashSource:  opportunity.flashSource ?? "",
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
  private _scoreProfitability(opp: ArbitrageOpportunity, ethPrice: number): number {
    const profit = opp.netProfitUsd;
    if (profit <= 0) return 0;

    const gasCostUsd = (Number(opp.gasCostEth) / 1e18) * ethPrice;
    // Update dynamic threshold on every score call
    if (gasCostUsd > 0) this.setDynamicMinProfit(gasCostUsd);

    // Sigmoid curve anchored to dynamic minimum, not the static config floor
    const min = this.getDynamicMinProfit();
    const x = profit / min;
    const sigmoid = 1 / (1 + Math.exp(-2 * (x - 1.5)));
    return Math.min(sigmoid * 1.2, 1);
  }

  private _scoreLiquidity(opp: ArbitrageOpportunity): number {
    const tradeSize = Number(opp.flashLoanAmount) / 1e18;
    let liquidityScore = 1;

    for (const step of opp.path) {
      if (!step.poolAddress) continue;
      // Use price impact as liquidity proxy: lower impact = higher liquidity
      // priceImpact of 0% → score 1, 1% → score 0.8, 5% → score 0.3
      const impactScore = Math.exp(-step.priceImpact * 20);
      liquidityScore = Math.min(liquidityScore, impactScore);
    }

    return Math.max(liquidityScore, 0);
  }

  private _scoreSlippage(opp: ArbitrageOpportunity): number {
    let maxImpact = 0;
    for (const step of opp.path) {
      maxImpact = Math.max(maxImpact, step.priceImpact);
    }

    const maxSlippage = this.config.maxSlippageBps / 10_000;
    if (maxImpact >= maxSlippage) return 0;

    // Linear decay from 1 (0% impact) to 0 (at maxSlippage)
    return 1 - maxImpact / maxSlippage;
  }

  private _scoreGasEfficiency(opp: ArbitrageOpportunity, ethPrice: number): number {
    const gasCostUsd = (Number(opp.gasCostEth) / 1e18) * ethPrice;
    const profit = opp.netProfitUsd; // use NET (already deducting gas)
    if (gasCostUsd <= 0 || profit <= 0) return 0;

    // Score against the multiplier requirement:
    // at exactly N×gas → score 0.5, at 2N×gas → score ~0.9, below N×gas → 0
    const ratio = profit / (gasCostUsd * this.config.gasProfitMultiplier);
    if (ratio < 1) return 0; // below required multiplier
    return Math.min(1 - Math.exp(-ratio + 1), 1);
  }

  private _scoreMomentum(opp: ArbitrageOpportunity): number {
    if (opp.path.length === 0) return 0.5;
    const poolAddr = opp.path[0].poolAddress;
    const history = this.momentumHistory.get(poolAddr);
    if (!history || history.prices.length < 3) return 0.5;

    const prices = history.prices;
    const n = prices.length;

    // Simple momentum: compare recent average vs older average
    const half = Math.floor(n / 2);
    const recentAvg = prices.slice(n - half).reduce((a, b) => a + b, 0) / half;
    const olderAvg  = prices.slice(0, half).reduce((a, b) => a + b, 0) / half;

    if (olderAvg === 0) return 0.5;
    const momentum = (recentAvg - olderAvg) / olderAvg;

    // Normalise to 0–1: strong positive momentum → 0.9, mean-reverting → 0.6
    const score = 0.5 + Math.tanh(momentum * 50) * 0.4;
    return Math.max(0, Math.min(1, score));
  }

  // ── Execution gate ─────────────────────────────────────────────────────────
  // All hard gates must pass. A failure returns shouldExecute=false and the
  // reason is visible in the live logs and opportunities panel.
  private _shouldExecute(
    opp: ArbitrageOpportunity,
    overall: number,
    confidence: number,
    profitScore: number,
    liquidityScore: number,
    slippageScore: number,
  ): { shouldExecute: boolean; rejectReason?: string } {

    // ── Hard gate 1: auto-trade enabled ──────────────────────────────────────
    if (!this.config.autoTradeEnabled) {
      return { shouldExecute: false, rejectReason: "AUTO_TRADE_DISABLED" };
    }

    // ── Hard gate 2: positive net profit ─────────────────────────────────────
    if (opp.netProfitUsd <= 0) {
      return { shouldExecute: false, rejectReason: `NET_LOSS ($${opp.netProfitUsd.toFixed(4)})` };
    }

    // ── Hard gate 3: profit must exceed dynamic floor (gas × multiplier) ─────
    // This is the critical gate. Every trade that passes here has profit that
    // exceeds the gas cost by the configured multiplier. Trades that pass only
    // the static min but fail the dynamic floor will lose money on BSC.
    const effectiveMin = this.getDynamicMinProfit();
    if (opp.netProfitUsd < effectiveMin) {
      return {
        shouldExecute: false,
        rejectReason: `PROFIT_BELOW_MIN ($${opp.netProfitUsd.toFixed(2)} < $${effectiveMin.toFixed(2)} dynamic floor)`,
      };
    }

    // ── Hard gate 4: per-hop slippage ceiling ─────────────────────────────────
    // If any single leg has >0.5% price impact, the simulation output is
    // unreliable (V3 tick-crossing not modelled; V2 shallow pool).
    const maxHopSlippage = opp.path.length > 0
      ? Math.max(...opp.path.map(s => s.priceImpact))
      : 0;
    if (maxHopSlippage > HARD_GATES.MAX_HOP_SLIPPAGE) {
      return {
        shouldExecute: false,
        rejectReason: `HOP_SLIPPAGE_EXCEEDED (${(maxHopSlippage * 100).toFixed(3)}% > ${(HARD_GATES.MAX_HOP_SLIPPAGE * 100).toFixed(1)}%)`,
      };
    }

    // ── Hard gate 5: trade size bounds ────────────────────────────────────────
    if (opp.flashLoanAmount > this.config.maxTradeSize) {
      return { shouldExecute: false, rejectReason: "TRADE_SIZE_EXCEEDS_MAX" };
    }
    if (opp.flashLoanAmount < this.config.minTradeSize) {
      return { shouldExecute: false, rejectReason: "TRADE_SIZE_BELOW_MIN" };
    }

    // ── Hard gate 6: opportunity must not be stale ────────────────────────────
    const age = Date.now() - opp.detectedAt;
    if (age > HARD_GATES.MAX_AGE_MS) {
      return { shouldExecute: false, rejectReason: `STALE (${age}ms old)` };
    }

    // ── Soft diagnostics (logged only, do NOT block) ──────────────────────────
    const warnings: string[] = [];
    if (confidence < this.config.minConfidence) {
      warnings.push(`conf ${(confidence * 100).toFixed(1)}% < ${(this.config.minConfidence * 100).toFixed(0)}% target`);
    }
    if (overall < 0.50) {
      warnings.push(`score ${overall.toFixed(3)} < 0.50`);
    }
    if (liquidityScore < 0.3) {
      warnings.push(`liquidity score low (${liquidityScore.toFixed(3)})`);
    }
    if (warnings.length > 0) {
      logger.warn(SRC, `Soft warnings [${opp.id.slice(0, 8)}]: ${warnings.join(" | ")}`);
    }

    return { shouldExecute: true, rejectReason: warnings.length ? warnings.join(" | ") : undefined };
  }

  // ── Momentum updates ──────────────────────────────────────────────────────
  recordPrice(poolAddress: string, price: number): void {
    let state = this.momentumHistory.get(poolAddress);
    if (!state) {
      state = { prices: [], timestamps: [] };
      this.momentumHistory.set(poolAddress, state);
    }

    const now = Date.now();
    state.prices.push(price);
    state.timestamps.push(now);

    // Prune old data
    while (
      state.timestamps.length > this.MOMENTUM_WINDOW ||
      (state.timestamps.length > 0 && now - state.timestamps[0] > this.MOMENTUM_PERIOD_MS)
    ) {
      state.prices.shift();
      state.timestamps.shift();
    }
  }

  updateWeights(weights: Partial<ScoringWeights>): void {
    const updated = { ...this.weights, ...weights };
    const total = Object.values(updated).reduce((a, b) => a + b, 0);
    // Normalise so weights sum to 1
    (Object.keys(updated) as (keyof ScoringWeights)[]).forEach(k => {
      updated[k] = updated[k] / total;
    });
    this.weights = updated;
    logger.info(SRC, "Scoring weights updated", this.weights);
  }
}
