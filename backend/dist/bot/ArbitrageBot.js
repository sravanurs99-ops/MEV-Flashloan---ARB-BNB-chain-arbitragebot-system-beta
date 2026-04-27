"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ArbitrageBot = void 0;
const events_1 = require("events");
const config_1 = require("../config/config");
const RPCManager_1 = require("../infrastructure/RPCManager");
const PoolStateManager_1 = require("../data/PoolStateManager");
const MempoolMonitor_1 = require("../data/MempoolMonitor");
const ArbitrageDetector_1 = require("../strategy/ArbitrageDetector");
const DecisionEngine_1 = require("../strategy/DecisionEngine");
const FlashLoanExecutor_1 = require("../execution/FlashLoanExecutor");
const FlashbotsRelay_1 = require("../execution/FlashbotsRelay");
const GasOracle_1 = require("../execution/GasOracle");
const WebSocketServer_1 = require("../api/WebSocketServer");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "ArbitrageBot";
class ArbitrageBot extends events_1.EventEmitter {
    running = false;
    startTime = 0;
    config;
    // Per-chain infrastructure
    rpcManagers = new Map();
    poolManagers = new Map();
    mempoolMonitors = new Map();
    detectors = new Map();
    decisionEngines = new Map();
    flashbotsRelays = new Map();
    gasOracle;
    executor = null;
    wsServer;
    // State
    tradeHistory = [];
    pnlHistory = [];
    totalProfitUsd = 0;
    ethPriceUsd = 2000; // default, refreshed regularly
    errorsLast5Min = 0;
    oppsDetectedLast5Min = 0;
    tradesLast5Min = 0;
    activeOpportunities = [];
    // Active trades counter (for concurrency limit)
    activeTrades = 0;
    constructor() {
        super();
        this.config = { ...config_1.BOT_CONFIG };
        // Apply per-chain profile for the primary active chain at startup.
        // .env values that were explicitly set will already be in BOT_CONFIG;
        // profile values only fill gaps where .env used the default.
        const primaryChain = config_1.APP_CONFIG.activeChains[0];
        const profile = config_1.CHAIN_PROFILES[primaryChain];
        if (profile) {
            // Only override if the env default wasn't changed by the user
            const envMin = parseFloat(process.env.MIN_PROFIT_USD ?? "");
            const envGas = parseInt(process.env.MAX_GAS_PRICE_GWEI ?? "");
            const envConf = parseFloat(process.env.MIN_CONFIDENCE ?? "");
            if (isNaN(envMin))
                this.config.minProfitUsd = profile.minProfitUsd;
            if (isNaN(envGas))
                this.config.maxGasPriceGwei = profile.maxGasPriceGwei;
            if (isNaN(envConf))
                this.config.minConfidence = profile.minConfidence;
            this.config.gasProfitMultiplier = profile.gasProfitMultiplier;
        }
    }
    // ── Lifecycle ──────────────────────────────────────────────────────────────
    async start() {
        if (this.running)
            return;
        this.running = true;
        this.startTime = Date.now();
        Logger_1.default.info(SRC, "Starting MEV arbitrage bot");
        await this._initInfrastructure();
        await this._initChains();
        this._startPriceRefresh();
        this._startMetricsReset();
        this.wsServer.pipeLogger();
        Logger_1.default.info(SRC, "Bot started successfully", {
            chains: config_1.APP_CONFIG.activeChains,
            autoTrade: this.config.autoTradeEnabled,
        });
        this.wsServer.broadcast("BOT_STATUS", { running: true, startedAt: this.startTime });
    }
    stop() {
        if (!this.running)
            return;
        this.running = false;
        for (const m of this.mempoolMonitors.values())
            m.stop();
        for (const d of this.detectors.values())
            d.stop();
        for (const r of this.rpcManagers.values())
            r.stopHealthChecks();
        Logger_1.default.info(SRC, "Bot stopped");
        this.wsServer.broadcast("BOT_STATUS", { running: false });
    }
    // ── Init ────────────────────────────────────────────────────────────────────
    async _initInfrastructure() {
        this.wsServer = new WebSocketServer_1.WebSocketServer(config_1.APP_CONFIG.wsPort);
        // Find first chain that actually has RPC URLs configured
        const primaryChainId = config_1.APP_CONFIG.activeChains.find(id => {
            const cfg = config_1.CHAIN_CONFIGS[id];
            return cfg && RPCManager_1.RPCManager.hasEndpoints(cfg);
        });
        if (!primaryChainId) {
            Logger_1.default.warn(SRC, "No RPC endpoints found for any active chain. " +
                "The API server will start but trading is disabled until .env is configured. " +
                "Set ETH_RPC_URL_1, ARB_RPC_URL_1, or BSC_RPC_URL_1 in your .env file.");
            return;
        }
        const primaryChainConfig = config_1.CHAIN_CONFIGS[primaryChainId];
        const primaryRPC = new RPCManager_1.RPCManager(primaryChainId, primaryChainConfig);
        this.rpcManagers.set(primaryChainId, primaryRPC);
        this.gasOracle = new GasOracle_1.GasOracle(primaryRPC);
    }
    async _initChains() {
        for (const chainId of config_1.APP_CONFIG.activeChains) {
            const chainConfig = config_1.CHAIN_CONFIGS[chainId];
            // Skip chains with no RPC URLs — don't crash, just warn
            if (!chainConfig || !RPCManager_1.RPCManager.hasEndpoints(chainConfig)) {
                Logger_1.default.warn(SRC, `Chain ${chainId} skipped — no RPC URL configured. ` +
                    `Add ${chainId === 1 ? "ETH_RPC_URL_1" : chainId === 42161 ? "ARB_RPC_URL_1" : "BSC_RPC_URL_1"} to .env`);
                continue;
            }
            Logger_1.default.info(SRC, `Initialising chain ${chainId} (${chainConfig.name})`);
            // RPC
            const rpc = this.rpcManagers.get(chainId) ?? new RPCManager_1.RPCManager(chainId, chainConfig);
            this.rpcManagers.set(chainId, rpc);
            rpc.startHealthChecks();
            // Flashbots relay — Ethereum mainnet only.
            // Arbitrum uses a sequencer; BSC uses standard mempool.
            // A missing signing key means the system gracefully falls back to public mempool.
            const profile = config_1.CHAIN_PROFILES[chainId];
            const isFlashbotsKeyValid = config_1.APP_CONFIG.flashbotsSigningKey &&
                config_1.APP_CONFIG.flashbotsSigningKey.length === 66 &&
                !config_1.APP_CONFIG.flashbotsSigningKey.includes("...");
            if (profile?.flashbotsEnabled &&
                isFlashbotsKeyValid &&
                chainConfig.flashbotsRelay) {
                const relay = new FlashbotsRelay_1.FlashbotsRelay(config_1.APP_CONFIG.flashbotsSigningKey, chainConfig.flashbotsRelay, rpc);
                this.flashbotsRelays.set(chainId, relay);
                Logger_1.default.info(SRC, `Flashbots relay enabled for chain ${chainId}`);
            }
            else {
                Logger_1.default.info(SRC, `Chain ${chainId} (${chainConfig.name}): using public mempool (no Flashbots)`);
            }
            // Pool state
            const poolManager = new PoolStateManager_1.PoolStateManager(chainId, rpc);
            this.poolManagers.set(chainId, poolManager);
            const chainDexes = config_1.DEX_CONFIGS.filter(d => d.chainId === chainId);
            const tokens = config_1.TOKEN_LIST.ETH[chainId] ?? {};
            const tokenAddrs = Object.values(tokens).map((t) => t.address);
            const pairs = [];
            for (let i = 0; i < tokenAddrs.length; i++) {
                for (let j = i + 1; j < tokenAddrs.length; j++) {
                    pairs.push([tokenAddrs[i], tokenAddrs[j]]);
                }
            }
            await poolManager.init(chainDexes, pairs);
            // Mempool
            const mempool = new MempoolMonitor_1.MempoolMonitor(rpc);
            this.mempoolMonitors.set(chainId, mempool);
            mempool.start();
            // Decision engine + detector
            const de = new DecisionEngine_1.DecisionEngine(this.config);
            this.decisionEngines.set(chainId, de);
            const gasOracle = new GasOracle_1.GasOracle(rpc);
            const detector = new ArbitrageDetector_1.ArbitrageDetector(chainId, poolManager, de, gasOracle, this.config);
            detector.setEthPrice(this.ethPriceUsd);
            this.detectors.set(chainId, detector);
            detector.start();
            // Wire up events
            detector.on("opportunity", (opp) => this._onOpportunity(opp));
            detector.on("executable_opportunity", (opp) => this._onExecutableOpportunity(opp));
            rpc.on("health", (latencies) => {
                this.wsServer.broadcast("SYSTEM_HEALTH", this.getSystemHealth());
            });
        }
        // Build executor — only if at least one chain initialised and wallet key present
        if (this.rpcManagers.size === 0) {
            Logger_1.default.warn(SRC, "No chains initialised — executor disabled. Configure RPC URLs in .env to enable trading.");
            return;
        }
        const isWalletKeyValid = config_1.APP_CONFIG.walletPrivateKey &&
            config_1.APP_CONFIG.walletPrivateKey.length === 66 &&
            !config_1.APP_CONFIG.walletPrivateKey.includes("...");
        if (!isWalletKeyValid) {
            Logger_1.default.warn(SRC, "WALLET_PRIVATE_KEY not set or invalid — executor disabled. Set it in UI/env to enable trading.");
            return;
        }
        this.executor = new FlashLoanExecutor_1.FlashLoanExecutor(config_1.APP_CONFIG.walletPrivateKey, config_1.APP_CONFIG.contractAddresses, this.rpcManagers, this.flashbotsRelays, this.gasOracle, this.config.maxConcurrentTrades);
        this.executor.on("trade_start", (r) => this._onTradeStart(r));
        this.executor.on("trade_complete", (r) => this._onTradeComplete(r));
    }
    // ── Event handlers ─────────────────────────────────────────────────────────
    _onOpportunity(opp) {
        this.oppsDetectedLast5Min++;
        this.activeOpportunities = this.activeOpportunities
            .filter(o => Date.now() - o.detectedAt < this.config.opportunityTTLMs * 2)
            .concat(opp)
            .sort((a, b) => b.netProfitUsd - a.netProfitUsd)
            .slice(0, 50);
        this.wsServer.broadcast("OPPORTUNITY_DETECTED", opp);
    }
    async _onExecutableOpportunity(opp) {
        if (!this.config.autoTradeEnabled)
            return;
        if (this.activeTrades >= this.config.maxConcurrentTrades)
            return;
        await this._executeTrade(opp);
    }
    _onTradeStart(record) {
        this.activeTrades++;
        this.tradeHistory.push(record);
        this.wsServer.broadcast("TRADE_EXECUTED", record);
    }
    _onTradeComplete(record) {
        this.activeTrades = Math.max(0, this.activeTrades - 1);
        this.tradesLast5Min++;
        // Update the record in history
        const idx = this.tradeHistory.findIndex(t => t.id === record.id);
        if (idx >= 0)
            this.tradeHistory[idx] = record;
        // PnL tracking
        if (record.status === "included" && record.actualProfit) {
            const profitEth = Number(record.actualProfit) / 1e18;
            const profitUsd = profitEth * this.ethPriceUsd;
            this.totalProfitUsd += profitUsd;
            this.pnlHistory.push({
                timestamp: Date.now(),
                cumProfitUsd: this.totalProfitUsd,
                tradeProfit: profitUsd,
            });
        }
        this.wsServer.broadcast("TRADE_EXECUTED", record);
        this.wsServer.broadcast("PNL_UPDATE", this.getPnL());
    }
    async _executeTrade(opp) {
        if (!this.executor) {
            throw new Error("Executor not initialised — check WALLET_PRIVATE_KEY and RPC URLs in .env");
        }
        try {
            return await this.executor.enqueue(opp);
        }
        catch (err) {
            this.errorsLast5Min++;
            Logger_1.default.error(SRC, "Trade execution error", err.message);
            throw err;
        }
    }
    // ── Public control methods ─────────────────────────────────────────────────
    async executeManualTrade(opportunityId) {
        const opp = this.activeOpportunities.find(o => o.id === opportunityId);
        if (!opp)
            throw new Error(`Opportunity ${opportunityId} not found`);
        return this._executeTrade(opp);
    }
    getStatus() {
        // Collect dynamic min profit from primary chain's decision engine
        const primaryChainId = config_1.APP_CONFIG.activeChains[0];
        const de = this.decisionEngines.get(primaryChainId);
        const dynamicMinProfitUsd = de?.getDynamicMinProfit() ?? this.config.minProfitUsd;
        return {
            running: this.running,
            startedAt: this.startTime,
            uptime: this.running ? Date.now() - this.startTime : 0,
            activeTrades: this.activeTrades,
            flashbotsChains: Array.from(this.flashbotsRelays.keys()),
            dynamicMinProfitUsd,
            effectiveGasPriceGwei: this.config.maxGasPriceGwei,
        };
    }
    getConfig() { return { ...this.config }; }
    updateConfig(updates) {
        this.config = { ...this.config, ...updates };
        // Push to detectors via their public config accessor
        for (const [, det] of this.detectors) {
            det.updateConfig(this.config);
        }
        Logger_1.default.info(SRC, "Config updated", updates);
        this.wsServer.broadcast("BOT_STATUS", { config: this.config });
    }
    getActiveOpportunities() {
        return this.activeOpportunities.filter(o => Date.now() - o.detectedAt < this.config.opportunityTTLMs * 2);
    }
    getTradeHistory(offset = 0, limit = 100) {
        return this.tradeHistory.slice().reverse().slice(offset, offset + limit);
    }
    getTradeCount() { return this.tradeHistory.length; }
    getTradeById(id) {
        return this.tradeHistory.find(t => t.id === id);
    }
    getPnL() {
        const now = Date.now();
        const day = 86_400_000;
        const week = day * 7;
        const todayTrades = this.tradeHistory.filter(t => t.status === "included" && now - t.createdAt < day);
        const weekTrades = this.tradeHistory.filter(t => t.status === "included" && now - t.createdAt < week);
        const allSuccess = this.tradeHistory.filter(t => t.status === "included");
        const allFailed = this.tradeHistory.filter(t => t.status === "failed" || t.status === "reverted");
        const calcProfitUsd = (trades) => trades.reduce((sum, t) => {
            const eth = t.actualProfit ? Number(t.actualProfit) / 1e18 : 0;
            return sum + eth * this.ethPriceUsd;
        }, 0);
        const profits = allSuccess.map(t => Number(t.actualProfit ?? 0n) / 1e18 * this.ethPriceUsd);
        const best = profits.length ? Math.max(...profits) : 0;
        const worst = profits.length ? Math.min(...profits) : 0;
        return {
            timestamp: now,
            totalProfitUsd: this.totalProfitUsd,
            dailyProfitUsd: calcProfitUsd(todayTrades),
            weeklyProfitUsd: calcProfitUsd(weekTrades),
            totalTrades: this.tradeHistory.length,
            successfulTrades: allSuccess.length,
            failedTrades: allFailed.length,
            winRate: this.tradeHistory.length > 0 ? allSuccess.length / this.tradeHistory.length : 0,
            avgProfitPerTrade: allSuccess.length > 0 ? this.totalProfitUsd / allSuccess.length : 0,
            bestTrade: best,
            worstTrade: worst,
        };
    }
    getPnLChart(period) {
        const now = Date.now();
        const windowMs = period === "24h" ? 86_400_000
            : period === "7d" ? 604_800_000
                : period === "30d" ? 2_592_000_000
                    : 86_400_000;
        return this.pnlHistory.filter(p => now - p.timestamp < windowMs);
    }
    getSystemHealth() {
        const latencies = {};
        for (const [chainId, rpc] of this.rpcManagers) {
            const rpcLatencies = rpc.getLatencies();
            for (const [url, ms] of Object.entries(rpcLatencies)) {
                latencies[`chain${chainId}:${url}`] = ms;
            }
        }
        return {
            rpcLatencies: latencies,
            wsConnected: this.wsServer.clientCount > 0,
            mempoolActive: Array.from(this.mempoolMonitors.values()).some(_ => true),
            lastBlockProcessed: 0,
            blockDelay: 0,
            executionQueueDepth: 0,
            uptime: this.running ? Date.now() - this.startTime : 0,
            errorsLast5Min: this.errorsLast5Min,
            opportunitiesDetectedLast5Min: this.oppsDetectedLast5Min,
            tradesExecutedLast5Min: this.tradesLast5Min,
        };
    }
    approveToken(address) {
        if (!this.config.whitelistedTokens.includes(address)) {
            this.config.whitelistedTokens.push(address);
        }
    }
    blacklistToken(address) {
        this.config.blacklistedTokens.push(address);
        for (const det of this.detectors.values())
            det.flagHoneypot(address);
    }
    // ── Background tasks ──────────────────────────────────────────────────────
    _startPriceRefresh() {
        const refresh = async () => {
            try {
                const url = config_1.APP_CONFIG.ethPriceApiUrl;
                const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
                const data = await res.json();
                if (data.ethereum?.usd) {
                    this.ethPriceUsd = data.ethereum.usd;
                    for (const det of this.detectors.values())
                        det.setEthPrice(this.ethPriceUsd);
                }
            }
            catch { }
        };
        refresh();
        setInterval(refresh, 60_000);
    }
    _startMetricsReset() {
        setInterval(() => {
            this.errorsLast5Min = 0;
            this.oppsDetectedLast5Min = 0;
            this.tradesLast5Min = 0;
            this.wsServer.broadcast("SYSTEM_HEALTH", this.getSystemHealth());
        }, 300_000);
    }
}
exports.ArbitrageBot = ArbitrageBot;
//# sourceMappingURL=ArbitrageBot.js.map