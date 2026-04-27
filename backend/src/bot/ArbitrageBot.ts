import { EventEmitter } from "events";
import {
  ChainId, BotConfig, ArbitrageOpportunity, TradeRecord, PnLSnapshot, SystemHealth,
} from "../types";
import { CHAIN_CONFIGS, CHAIN_PROFILES, DEX_CONFIGS, BOT_CONFIG, TOKEN_LIST, APP_CONFIG, TOP_9_BSC_PAIRS } from "../config/config";
import { RPCManager } from "../infrastructure/RPCManager";
import { PoolStateManager } from "../data/PoolStateManager";
import { MempoolMonitor } from "../data/MempoolMonitor";
import { ArbitrageDetector } from "../strategy/ArbitrageDetector";
import { DecisionEngine } from "../strategy/DecisionEngine";
import { FlashLoanExecutor } from "../execution/FlashLoanExecutor";
import { FlashbotsRelay } from "../execution/FlashbotsRelay";
import { FlashLiquidityChecker } from "../execution/FlashLiquidityChecker";
import { GasOracle } from "../execution/GasOracle";
import { WebSocketServer } from "../api/WebSocketServer";
import { WalletManager, WalletStatus } from "./WalletManager";
import logger from "../infrastructure/Logger";

const SRC = "ArbitrageBot";

interface PnLDataPoint {
  timestamp: number;
  cumProfitUsd: number;
  tradeProfit: number;
}

export class ArbitrageBot extends EventEmitter {
  private running = false;
  private startTime = 0;
  private config: BotConfig;

  // Per-chain infrastructure
  private rpcManagers = new Map<ChainId, RPCManager>();
  private poolManagers = new Map<ChainId, PoolStateManager>();
  private mempoolMonitors = new Map<ChainId, MempoolMonitor>();
  private detectors = new Map<ChainId, ArbitrageDetector>();
  private decisionEngines = new Map<ChainId, DecisionEngine>();
  private flashbotsRelays = new Map<ChainId, FlashbotsRelay>();
  private flashCheckers = new Map<ChainId, FlashLiquidityChecker>();
  private gasOracle!: GasOracle;
  private executor: FlashLoanExecutor | null = null;
  private wsServer!: WebSocketServer;
  private walletManager!: WalletManager;

  // State
  private tradeHistory: TradeRecord[] = [];
  private pnlHistory: PnLDataPoint[] = [];
  private totalProfitUsd = 0;
  private ethPriceUsd = 2000; // default, refreshed regularly
  private errorsLast5Min = 0;
  private oppsDetectedLast5Min = 0;
  private tradesLast5Min = 0;
  private activeOpportunities: ArbitrageOpportunity[] = [];

  // Active trades counter (for concurrency limit)
  private activeTrades = 0;

  // Mutable contract addresses — updated after deployment without requiring a restart
  private _deployedContracts = new Map<ChainId, string>();

  constructor() {
    super();
    this.config = { ...BOT_CONFIG };
    // Apply per-chain profile for the primary active chain at startup.
    // .env values that were explicitly set will already be in BOT_CONFIG;
    // profile values only fill gaps where .env used the default.
    const primaryChain = APP_CONFIG.activeChains[0];
    const profile = CHAIN_PROFILES[primaryChain];
    if (profile) {
      // Only override if the env default wasn't changed by the user
      const envMin = parseFloat(process.env.MIN_PROFIT_USD ?? "");
      const envGas = parseInt(process.env.MAX_GAS_PRICE_GWEI ?? "");
      const envConf = parseFloat(process.env.MIN_CONFIDENCE ?? "");
      if (isNaN(envMin))  this.config.minProfitUsd    = profile.minProfitUsd;
      if (isNaN(envGas))  this.config.maxGasPriceGwei = profile.maxGasPriceGwei;
      if (isNaN(envConf)) this.config.minConfidence   = profile.minConfidence;
      this.config.gasProfitMultiplier = profile.gasProfitMultiplier;
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.startTime = Date.now();
    logger.info(SRC, "Starting MEV arbitrage bot");

    await this._initInfrastructure();
    await this._initChains();
    
    this.walletManager = new WalletManager(this.rpcManagers, APP_CONFIG.activeChains);
    this.walletManager.start();

    this._startPriceRefresh();
    this._startMetricsReset();

    this.wsServer.pipeLogger();
    logger.info(SRC, "Bot started successfully", {
      chains: APP_CONFIG.activeChains,
      autoTrade: this.config.autoTradeEnabled,
    });
    this.wsServer.broadcast("BOT_STATUS", { running: true, startedAt: this.startTime });
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;

    for (const m of this.mempoolMonitors.values()) m.stop();
    for (const d of this.detectors.values()) d.stop();
    for (const r of this.rpcManagers.values()) r.stopHealthChecks();
    for (const fc of this.flashCheckers.values()) fc.stop();
    if (this.walletManager) this.walletManager.stop();

    logger.info(SRC, "Bot stopped");
    this.wsServer.broadcast("BOT_STATUS", { running: false });
  }

  // ── Init ────────────────────────────────────────────────────────────────────
  private async _initInfrastructure(): Promise<void> {
    this.wsServer = new WebSocketServer(APP_CONFIG.wsPort);

    // Find first chain that actually has RPC URLs configured
    const primaryChainId = APP_CONFIG.activeChains.find(id => {
      const cfg = CHAIN_CONFIGS[id];
      return cfg && RPCManager.hasEndpoints(cfg);
    });

    if (!primaryChainId) {
      logger.warn(SRC,
        "No RPC endpoints found for any active chain. " +
        "The API server will start but trading is disabled until .env is configured. " +
        "Set ETH_RPC_URL_1, ARB_RPC_URL_1, or BSC_RPC_URL_1 in your .env file."
      );
      return;
    }

    const primaryChainConfig = CHAIN_CONFIGS[primaryChainId];
    const primaryRPC = new RPCManager(primaryChainId, primaryChainConfig);
    this.rpcManagers.set(primaryChainId, primaryRPC);
    this.gasOracle = new GasOracle(primaryRPC);
  }

  private async _initChains(): Promise<void> {
    for (const chainId of APP_CONFIG.activeChains) {
      const chainConfig = CHAIN_CONFIGS[chainId];

      // Skip chains with no RPC URLs — don't crash, just warn
      if (!chainConfig || !RPCManager.hasEndpoints(chainConfig)) {
        logger.warn(SRC,
          `Chain ${chainId} skipped — no RPC URL configured. ` +
          `Add ${chainId === 1 ? "ETH_RPC_URL_1" : chainId === 42161 ? "ARB_RPC_URL_1" : "BSC_RPC_URL_1"} to .env`
        );
        continue;
      }

      logger.info(SRC, `Initialising chain ${chainId} (${chainConfig.name})`);

      // RPC
      const rpc = this.rpcManagers.get(chainId) ?? new RPCManager(chainId, chainConfig);
      this.rpcManagers.set(chainId, rpc);
      rpc.startHealthChecks();

      // Flashbots relay — Ethereum mainnet only.
      // Arbitrum uses a sequencer; BSC uses standard mempool.
      // A missing signing key means the system gracefully falls back to public mempool.
      const profile = CHAIN_PROFILES[chainId];
      const isFlashbotsKeyValid = APP_CONFIG.flashbotsSigningKey && 
        APP_CONFIG.flashbotsSigningKey.length === 66 && 
        !APP_CONFIG.flashbotsSigningKey.includes("...");

      if (
        profile?.flashbotsEnabled &&
        isFlashbotsKeyValid &&
        chainConfig.flashbotsRelay
      ) {
        const relay = new FlashbotsRelay(
          APP_CONFIG.flashbotsSigningKey,
          chainConfig.flashbotsRelay,
          rpc
        );
        this.flashbotsRelays.set(chainId, relay);
        logger.info(SRC, `Flashbots relay enabled for chain ${chainId}`);
      } else {
        logger.info(SRC, `Chain ${chainId} (${chainConfig.name}): using public mempool (no Flashbots)`);
      }

      // Flash liquidity checker — start before pool manager so cache is warm
      // when the first pool update fires
      const flashChecker = new FlashLiquidityChecker(rpc, chainId);
      await flashChecker.start();
      this.flashCheckers.set(chainId, flashChecker);

      // Pool state — top-9 BSC pairs initialised first for priority subscription
      const poolManager = new PoolStateManager(chainId, rpc);
      this.poolManagers.set(chainId, poolManager);

      const chainDexes = DEX_CONFIGS.filter(d => d.chainId === chainId);
      const tokens = TOKEN_LIST.ETH[chainId as keyof typeof TOKEN_LIST.ETH] ?? {};
      const tokenAddrs = Object.values(tokens).map((t: { address: string }) => t.address);

      // Build all pairs from token list
      const allPairs: [string, string][] = [];
      for (let i = 0; i < tokenAddrs.length; i++) {
        for (let j = i + 1; j < tokenAddrs.length; j++) {
          allPairs.push([tokenAddrs[i], tokenAddrs[j]]);
        }
      }

      // Put top-9 BSC pairs first so they get pool subscriptions with highest priority.
      // Other dynamically-derived pairs follow after.
      const priorityPairs: [string, string][] = chainId === 56 ? TOP_9_BSC_PAIRS : [];
      const prioritySet = new Set(
        priorityPairs.map(([a, b]) => [a.toLowerCase(), b.toLowerCase()].sort().join("-"))
      );
      const remainingPairs = allPairs.filter(
        ([a, b]) => !prioritySet.has([a.toLowerCase(), b.toLowerCase()].sort().join("-"))
      );
      const pairs: [string, string][] = [...priorityPairs, ...remainingPairs];

      await poolManager.init(chainDexes, pairs);

      // Mempool
      const mempool = new MempoolMonitor(rpc);
      this.mempoolMonitors.set(chainId, mempool);
      mempool.start();

      // Decision engine + detector
      const de = new DecisionEngine(this.config);
      this.decisionEngines.set(chainId, de);

      const gasOracle = new GasOracle(rpc);
      const detector = new ArbitrageDetector(chainId, poolManager, de, gasOracle, this.config, flashChecker);
      detector.setEthPrice(this.ethPriceUsd);
      this.detectors.set(chainId, detector);
      detector.start();

      // Wire up events
      detector.on("opportunity", (opp: ArbitrageOpportunity) => this._onOpportunity(opp));
      detector.on("executable_opportunity", (opp: ArbitrageOpportunity) => this._onExecutableOpportunity(opp));
      rpc.on("health", (latencies: Record<string, number>) => {
        this.wsServer.broadcast("SYSTEM_HEALTH", this.getSystemHealth());
      });
    }

    // Build executor — only if at least one chain initialised and wallet key present
    if (this.rpcManagers.size === 0) {
      logger.warn(SRC, "No chains initialised — executor disabled. Configure RPC URLs in .env to enable trading.");
      return;
    }
    const isWalletKeyValid = APP_CONFIG.walletPrivateKey && 
      APP_CONFIG.walletPrivateKey.length === 66 && 
      !APP_CONFIG.walletPrivateKey.includes("...");
      
    if (!isWalletKeyValid) {
      logger.warn(SRC, "WALLET_PRIVATE_KEY not set or invalid — executor disabled. Set it in UI/env to enable trading.");
      return;
    }

    this.executor = new FlashLoanExecutor(
      APP_CONFIG.walletPrivateKey,
      APP_CONFIG.contractAddresses,
      this.rpcManagers,
      this.flashbotsRelays,
      this.gasOracle,
      this.config.maxConcurrentTrades
    );
    this.executor.on("trade_start", (r: TradeRecord) => this._onTradeStart(r));
    this.executor.on("trade_complete", (r: TradeRecord) => this._onTradeComplete(r));
  }

  // ── Event handlers ─────────────────────────────────────────────────────────
  private _onOpportunity(opp: ArbitrageOpportunity): void {
    this.oppsDetectedLast5Min++;
    this.activeOpportunities = this.activeOpportunities
      .filter(o => Date.now() - o.detectedAt < this.config.opportunityTTLMs * 2)
      .concat(opp)
      .sort((a, b) => b.netProfitUsd - a.netProfitUsd)
      .slice(0, 50);

    this.wsServer.broadcast("OPPORTUNITY_DETECTED", opp);
  }

  private async _onExecutableOpportunity(opp: ArbitrageOpportunity): Promise<void> {
    if (!this.config.autoTradeEnabled) return;
    if (this.activeTrades >= this.config.maxConcurrentTrades) return;

    await this._executeTrade(opp);
  }

  private _onTradeStart(record: TradeRecord): void {
    this.activeTrades++;
    this.tradeHistory.push(record);
    this.wsServer.broadcast("TRADE_EXECUTED", record);
  }

  private _onTradeComplete(record: TradeRecord): void {
    this.activeTrades = Math.max(0, this.activeTrades - 1);
    this.tradesLast5Min++;

    // Update the record in history
    const idx = this.tradeHistory.findIndex(t => t.id === record.id);
    if (idx >= 0) this.tradeHistory[idx] = record;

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
      // Force wallet refresh immediately after a successful trade
      if (this.walletManager) this.walletManager.updateBalances();
    }

    this.wsServer.broadcast("TRADE_EXECUTED", record);
    this.wsServer.broadcast("PNL_UPDATE", this.getPnL());
  }

  private async _executeTrade(opp: ArbitrageOpportunity): Promise<TradeRecord> {
    if (!this.executor) {
      throw new Error("Executor not initialised — check WALLET_PRIVATE_KEY and RPC URLs in .env");
    }
    logger.info(SRC, `Attempting trade [${opp.id.slice(0,8)}]`, {
      chain: opp.chainId,
      route: opp.path.map(s => `${s.tokenIn.symbol}→${s.tokenOut.symbol}@${s.dex}`).join(" "),
      netProfitUsd: opp.netProfitUsd.toFixed(4),
      loanAmount: (Number(opp.flashLoanAmount) / 1e18).toFixed(6),
      token: opp.tokenIn.symbol,
      confidence: (opp.score.confidenceScore * 100).toFixed(1) + "%",
      overall: opp.score.overall.toFixed(3),
      warnings: opp.score.rejectReason || "none",
    });
    try {
      const record = await this.executor.enqueue(opp);
      logger.info(SRC, `Trade queued [${opp.id.slice(0,8)}] → status: ${record.status}`);
      return record;
    } catch (err) {
      this.errorsLast5Min++;
      const msg = (err as Error).message ?? String(err);
      logger.error(SRC, `Trade FAILED [${opp.id.slice(0,8)}]`, {
        error: msg,
        chain: opp.chainId,
        route: opp.path.map(s => `${s.tokenIn.symbol}→${s.tokenOut.symbol}@${s.dex}`).join(" "),
        netProfitUsd: opp.netProfitUsd.toFixed(4),
        confidence: (opp.score.confidenceScore * 100).toFixed(1) + "%",
        scores: {
          profit: opp.score.profitScore.toFixed(3),
          liquidity: opp.score.liquidityScore.toFixed(3),
          slippage: opp.score.slippageScore.toFixed(3),
          gas: opp.score.gasScore.toFixed(3),
        },
        contractAddress: this.rpcManagers.size > 0
          ? (APP_CONFIG.contractAddresses[opp.chainId as keyof typeof APP_CONFIG.contractAddresses] || "NOT_DEPLOYED")
          : "NO_RPC",
      });
      throw err;
    }
  }

  // ── Public control methods ─────────────────────────────────────────────────
  async executeManualTrade(opportunityId: string): Promise<TradeRecord> {
    const opp = this.activeOpportunities.find(o => o.id === opportunityId);
    if (!opp) throw new Error(`Opportunity ${opportunityId} not found`);
    return this._executeTrade(opp);
  }

  getStatus(): {
    running: boolean; startedAt: number; uptime: number; activeTrades: number;
    flashbotsChains: number[]; dynamicMinProfitUsd: number; effectiveGasPriceGwei: number;
    walletStatus: Record<string, WalletStatus>; contractAddresses: Record<number, string>;
    activeChains: number[];
  } {
    // Collect dynamic min profit from primary chain's decision engine
    const primaryChainId = APP_CONFIG.activeChains[0];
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
      walletStatus: this.walletManager?.getStatus() || {},
      contractAddresses: Object.fromEntries(
        APP_CONFIG.activeChains.map(id => [
          id,
          this._deployedContracts.get(id) || APP_CONFIG.contractAddresses[id as keyof typeof APP_CONFIG.contractAddresses] || "",
        ])
      ) as Record<number, string>,
      activeChains: APP_CONFIG.activeChains,
    };
  }

  /** Called by RestAPI after a successful contract deployment so getStatus() immediately reflects the new address. */
  updateContractAddress(chainId: ChainId, address: string): void {
    this._deployedContracts.set(chainId, address);
    // Also update the executor's address map if it's already running
    if (this.executor) {
      this.executor.updateContractAddress(chainId, address);
    }
    this.wsServer.broadcast("BOT_STATUS", {
      contractAddresses: Object.fromEntries(
        APP_CONFIG.activeChains.map(id => [
          id,
          this._deployedContracts.get(id) || APP_CONFIG.contractAddresses[id as keyof typeof APP_CONFIG.contractAddresses] || "",
        ])
      ),
    });
  }

  getConfig(): BotConfig { return { ...this.config }; }

  updateConfig(updates: Partial<BotConfig>): void {
    this.config = { ...this.config, ...updates };
    // Push to detectors via their public config accessor
    for (const [, det] of this.detectors) {
      det.updateConfig(this.config);
    }
    logger.info(SRC, "Config updated", updates);
    this.wsServer.broadcast("BOT_STATUS", { config: this.config });
  }

  getActiveOpportunities(): ArbitrageOpportunity[] {
    return this.activeOpportunities.filter(o => Date.now() - o.detectedAt < this.config.opportunityTTLMs * 2);
  }

  getTradeHistory(offset = 0, limit = 100): TradeRecord[] {
    return this.tradeHistory.slice().reverse().slice(offset, offset + limit);
  }

  getTradeCount(): number { return this.tradeHistory.length; }

  getTradeById(id: string): TradeRecord | undefined {
    return this.tradeHistory.find(t => t.id === id);
  }

  getPnL(): PnLSnapshot {
    const now = Date.now();
    const day = 86_400_000;
    const week = day * 7;

    const todayTrades = this.tradeHistory.filter(
      t => t.status === "included" && now - t.createdAt < day
    );
    const weekTrades = this.tradeHistory.filter(
      t => t.status === "included" && now - t.createdAt < week
    );
    const allSuccess = this.tradeHistory.filter(t => t.status === "included");
    const allFailed = this.tradeHistory.filter(t => t.status === "failed" || t.status === "reverted");

    const calcProfitUsd = (trades: TradeRecord[]) =>
      trades.reduce((sum, t) => {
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

  getPnLChart(period: string): PnLDataPoint[] {
    const now = Date.now();
    const windowMs = period === "24h" ? 86_400_000
      : period === "7d" ? 604_800_000
      : period === "30d" ? 2_592_000_000
      : 86_400_000;
    return this.pnlHistory.filter(p => now - p.timestamp < windowMs);
  }

  getSystemHealth(): SystemHealth {
    const latencies: Record<string, number> = {};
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

  approveToken(address: string): void {
    if (!this.config.whitelistedTokens.includes(address)) {
      this.config.whitelistedTokens.push(address);
    }
  }

  blacklistToken(address: string): void {
    this.config.blacklistedTokens.push(address);
    for (const det of this.detectors.values()) det.flagHoneypot(address);
  }

  // ── Background tasks ──────────────────────────────────────────────────────
  private _startPriceRefresh(): void {
    const refresh = async () => {
      try {
        const url = APP_CONFIG.ethPriceApiUrl;
        const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
        const data = await res.json() as { ethereum?: { usd: number } };
        if (data.ethereum?.usd) {
          this.ethPriceUsd = data.ethereum.usd;
          for (const det of this.detectors.values()) det.setEthPrice(this.ethPriceUsd);
        }
      } catch {}
    };

    refresh();
    setInterval(refresh, 60_000);
  }

  private _startMetricsReset(): void {
    setInterval(() => {
      this.errorsLast5Min = 0;
      this.oppsDetectedLast5Min = 0;
      this.tradesLast5Min = 0;
      this.wsServer.broadcast("SYSTEM_HEALTH", this.getSystemHealth());
    }, 300_000);
  }
}
