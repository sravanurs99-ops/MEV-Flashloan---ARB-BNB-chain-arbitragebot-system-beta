"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimeFilterPlugin = exports.GasGuardPlugin = exports.TriangularBoostPlugin = exports.pluginRegistry = exports.PluginRegistry = void 0;
/** Registry of active plugins */
class PluginRegistry {
    plugins = [];
    register(plugin) {
        this.plugins.push(plugin);
        console.log(`[PluginRegistry] Registered: ${plugin.name} v${plugin.version}`);
    }
    unregister(name) {
        this.plugins = this.plugins.filter(p => p.name !== name);
    }
    run(opp, score, ethPriceUsd) {
        let current = score;
        for (const plugin of this.plugins) {
            try {
                current = plugin.evaluate(opp, current, ethPriceUsd);
            }
            catch (err) {
                console.warn(`[PluginRegistry] Plugin ${plugin.name} threw:`, err);
            }
        }
        return current;
    }
    list() {
        return this.plugins.map(p => `${p.name}@${p.version}`);
    }
}
exports.PluginRegistry = PluginRegistry;
exports.pluginRegistry = new PluginRegistry();
// ── Built-in example plugins ────────────────────────────────────────────────
/** Boost score for opportunities with >2 hops (triangular) */
exports.TriangularBoostPlugin = {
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
exports.GasGuardPlugin = {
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
exports.TimeFilterPlugin = {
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
//# sourceMappingURL=index.js.map