import { ArbitrageOpportunity, DecisionScore } from "../../types";

/**
 * Strategy Plugin Interface.
 * Plugins can modify the decision score before execution is gated.
 * Register plugins in ArbitrageBot to extend strategy logic without
 * touching core engine code.
 */
export interface StrategyPlugin {
  name: string;
  version: string;
  /** Return modified score, or the original if plugin does not apply */
  evaluate(opp: ArbitrageOpportunity, score: DecisionScore, ethPriceUsd: number): DecisionScore;
}

/** Registry of active plugins */
export class PluginRegistry {
  private plugins: StrategyPlugin[] = [];

  register(plugin: StrategyPlugin): void {
    this.plugins.push(plugin);
    console.log(`[PluginRegistry] Registered: ${plugin.name} v${plugin.version}`);
  }

  unregister(name: string): void {
    this.plugins = this.plugins.filter(p => p.name !== name);
  }

  run(opp: ArbitrageOpportunity, score: DecisionScore, ethPriceUsd: number): DecisionScore {
    let current = score;
    for (const plugin of this.plugins) {
      try {
        current = plugin.evaluate(opp, current, ethPriceUsd);
      } catch (err) {
        console.warn(`[PluginRegistry] Plugin ${plugin.name} threw:`, err);
      }
    }
    return current;
  }

  list(): string[] {
    return this.plugins.map(p => `${p.name}@${p.version}`);
  }
}

export const pluginRegistry = new PluginRegistry();

// ── Built-in example plugins ────────────────────────────────────────────────

/** Boost score for opportunities with >2 hops (triangular) */
export const TriangularBoostPlugin: StrategyPlugin = {
  name: "TriangularBoost",
  version: "1.0.0",
  evaluate(opp, score, _eth) {
    if (opp.path.length >= 3) {
      return {
        ...score,
        momentumScore: Math.min(score.momentumScore * 1.2, 1),
        overall: Math.min(score.overall * 1.05, 1),
      };
    }
    return score;
  },
};

/** Reduce confidence during high-gas periods */
export const GasGuardPlugin: StrategyPlugin = {
  name: "GasGuard",
  version: "1.0.0",
  evaluate(opp, score, ethPrice) {
    const gasCostUsd = (Number(opp.gasCostEth) / 1e18) * ethPrice;
    if (gasCostUsd > 50) {
      return {
        ...score,
        confidenceScore: score.confidenceScore * 0.7,
        gasScore: score.gasScore * 0.5,
        shouldExecute: false,
        rejectReason: `GAS_TOO_HIGH ($${gasCostUsd.toFixed(2)})`,
      };
    }
    return score;
  },
};

/** Time-of-day filter: avoid low-liquidity late-night hours UTC */
export const TimeFilterPlugin: StrategyPlugin = {
  name: "TimeFilter",
  version: "1.0.0",
  evaluate(_opp, score, _eth) {
    const hour = new Date().getUTCHours();
    // 2:00–5:00 UTC typically low liquidity
    if (hour >= 2 && hour < 5) {
      return {
        ...score,
        liquidityScore: score.liquidityScore * 0.7,
        overall: score.overall * 0.85,
      };
    }
    return score;
  },
};
