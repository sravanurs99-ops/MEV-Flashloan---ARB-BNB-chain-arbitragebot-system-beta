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
export declare class PluginRegistry {
    private plugins;
    register(plugin: StrategyPlugin): void;
    unregister(name: string): void;
    run(opp: ArbitrageOpportunity, score: DecisionScore, ethPriceUsd: number): DecisionScore;
    list(): string[];
}
export declare const pluginRegistry: PluginRegistry;
/** Boost score for opportunities with >2 hops (triangular) */
export declare const TriangularBoostPlugin: StrategyPlugin;
/** Reduce confidence during high-gas periods */
export declare const GasGuardPlugin: StrategyPlugin;
/** Time-of-day filter: avoid low-liquidity late-night hours UTC */
export declare const TimeFilterPlugin: StrategyPlugin;
//# sourceMappingURL=index.d.ts.map