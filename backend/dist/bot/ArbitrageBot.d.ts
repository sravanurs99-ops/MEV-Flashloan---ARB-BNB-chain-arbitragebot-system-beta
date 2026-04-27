import { EventEmitter } from "events";
import { BotConfig, ArbitrageOpportunity, TradeRecord, PnLSnapshot, SystemHealth } from "../types";
interface PnLDataPoint {
    timestamp: number;
    cumProfitUsd: number;
    tradeProfit: number;
}
export declare class ArbitrageBot extends EventEmitter {
    private running;
    private startTime;
    private config;
    private rpcManagers;
    private poolManagers;
    private mempoolMonitors;
    private detectors;
    private decisionEngines;
    private flashbotsRelays;
    private gasOracle;
    private executor;
    private wsServer;
    private tradeHistory;
    private pnlHistory;
    private totalProfitUsd;
    private ethPriceUsd;
    private errorsLast5Min;
    private oppsDetectedLast5Min;
    private tradesLast5Min;
    private activeOpportunities;
    private activeTrades;
    constructor();
    start(): Promise<void>;
    stop(): void;
    private _initInfrastructure;
    private _initChains;
    private _onOpportunity;
    private _onExecutableOpportunity;
    private _onTradeStart;
    private _onTradeComplete;
    private _executeTrade;
    executeManualTrade(opportunityId: string): Promise<TradeRecord>;
    getStatus(): {
        running: boolean;
        startedAt: number;
        uptime: number;
        activeTrades: number;
        flashbotsChains: number[];
        dynamicMinProfitUsd: number;
        effectiveGasPriceGwei: number;
    };
    getConfig(): BotConfig;
    updateConfig(updates: Partial<BotConfig>): void;
    getActiveOpportunities(): ArbitrageOpportunity[];
    getTradeHistory(offset?: number, limit?: number): TradeRecord[];
    getTradeCount(): number;
    getTradeById(id: string): TradeRecord | undefined;
    getPnL(): PnLSnapshot;
    getPnLChart(period: string): PnLDataPoint[];
    getSystemHealth(): SystemHealth;
    approveToken(address: string): void;
    blacklistToken(address: string): void;
    private _startPriceRefresh;
    private _startMetricsReset;
}
export {};
//# sourceMappingURL=ArbitrageBot.d.ts.map