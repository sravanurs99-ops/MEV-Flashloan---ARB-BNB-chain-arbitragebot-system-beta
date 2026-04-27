import { ArbitrageOpportunity, DecisionScore, BotConfig } from "../types";
interface ScoringWeights {
    profit: number;
    liquidity: number;
    slippage: number;
    gas: number;
    momentum: number;
}
export declare class DecisionEngine {
    private config;
    private weights;
    private momentumHistory;
    private readonly MOMENTUM_WINDOW;
    private readonly MOMENTUM_PERIOD_MS;
    private dynamicMinProfitUsd;
    constructor(config: BotConfig, weights?: Partial<ScoringWeights>);
    /** Called by ArbitrageDetector after each gas estimate */
    setDynamicMinProfit(gasCostUsd: number): void;
    getDynamicMinProfit(): number;
    score(opportunity: ArbitrageOpportunity, ethPriceUsd: number): DecisionScore;
    private _scoreProfitability;
    private _scoreLiquidity;
    private _scoreSlippage;
    private _scoreGasEfficiency;
    private _scoreMomentum;
    private _shouldExecute;
    recordPrice(poolAddress: string, price: number): void;
    updateWeights(weights: Partial<ScoringWeights>): void;
}
export {};
//# sourceMappingURL=DecisionEngine.d.ts.map