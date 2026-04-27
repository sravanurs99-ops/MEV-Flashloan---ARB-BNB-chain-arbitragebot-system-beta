const BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

async function req<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (!res.ok) throw new Error(`API ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  getBotStatus:    ()       => req<BotStatus>("/api/bot/status"),
  startBot:        ()       => req<{ status: string }>("/api/bot/start",  { method: "POST" }),
  stopBot:         ()       => req<{ status: string }>("/api/bot/stop",   { method: "POST" }),
  getConfig:       ()       => req<BotConfig>("/api/config"),
  updateConfig:    (c: Partial<BotConfig>) =>
                              req<BotConfig>("/api/config", { method: "PATCH", body: JSON.stringify(c) }),
  getTrades:       (offset = 0, limit = 100) =>
                              req<{ trades: TradeRecord[]; total: number }>(`/api/trades?offset=${offset}&limit=${limit}`),
  getPnL:          ()       => req<PnLSnapshot>("/api/pnl"),
  getPnLChart:     (p = "24h") => req<PnLDataPoint[]>(`/api/pnl/chart?period=${p}`),
  getOpportunities:()       => req<ArbitrageOpportunity[]>("/api/opportunities"),
  getSystemHealth: ()       => req<SystemHealth>("/api/health/system"),
  getLogs:         (limit = 200) => req<LogEntry[]>(`/api/logs?limit=${limit}`),
  executeTrade:    (id: string) =>
                              req<TradeRecord>("/api/trade/execute", { method: "POST", body: JSON.stringify({ opportunityId: id }) }),
  approveToken:    (address: string) =>
                              req("/api/tokens/approve", { method: "POST", body: JSON.stringify({ address }) }),
  blacklistToken:  (address: string) =>
                              req("/api/tokens/blacklist", { method: "POST", body: JSON.stringify({ address }) }),
  getEnv:          ()       => req<Record<string, string>>("/api/env"),
  updateEnv:       (env: Record<string, string>) =>
                              req<{ status: string }>("/api/env", { method: "POST", body: JSON.stringify(env) }),
  getContractCode: ()       => req<{ code: string }>("/api/contract/code"),
  deployContract:  (chainId: number) =>
                              req<{ address: string, status: string }>("/api/contract/deploy", { method: "POST", body: JSON.stringify({ chainId }) }),
};

// ── Type definitions (mirror backend types) ────────────────────────────────
export interface TokenBalance {
  symbol: string;
  address: string;
  balanceRaw: string;
  balanceFormatted: string;
}

export interface WalletStatus {
  address: string;
  nativeBalance: string;
  nativeBalanceFormatted: string;
  tokens: TokenBalance[];
}

export interface BotStatus {
  running: boolean;
  startedAt: number;
  uptime: number;
  activeTrades: number;
  flashbotsChains: number[];
  dynamicMinProfitUsd: number;
  effectiveGasPriceGwei: number;
  walletStatus?: Record<string, WalletStatus>;
  contractAddresses?: Record<number, string>;
  activeChains?: number[];
}

export interface BotConfig {
  minProfitUsd: number;
  minConfidence: number;
  maxTradeSizeWei: string;
  maxSlippageBps: number;
  maxGasPriceGwei: number;
  gasProfitMultiplier: number; // profit must be >= N × gas cost
  autoTradeEnabled: boolean;
  simulationEnabled: boolean;
  maxConcurrentTrades: number;
  riskLimitUsd: number;
}

export interface TradeRecord {
  id: string;
  opportunityId: string;
  chainId: number;
  txHash?: string;
  bundleHash?: string;
  status: string;
  flashLoanToken: string;
  flashLoanAmount: string;
  expectedProfit: string;
  actualProfit?: string;
  gasUsed?: string;
  gasPrice?: string;
  gasCostEth?: string;
  executionTimeMs?: number;
  blockNumber?: number;
  score: DecisionScore;
  path: SwapStep[];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DecisionScore {
  overall: number;
  profitScore: number;
  liquidityScore: number;
  slippageScore: number;
  gasScore: number;
  momentumScore: number;
  confidenceScore: number;
  shouldExecute: boolean;
  rejectReason?: string;
}

export interface SwapStep {
  dex: string;
  tokenIn: { symbol: string; address: string; decimals: number };
  tokenOut: { symbol: string; address: string; decimals: number };
  amountIn: string;
  expectedAmountOut: string;
  priceImpact: number;
  fee: number;
  isV3: boolean;
  poolAddress: string;
}

export interface ArbitrageOpportunity {
  id: string;
  chainId: number;
  tokenIn: { symbol: string; address: string; decimals: number };
  path: SwapStep[];
  flashLoanAmount: string;
  expectedProfit: string;
  netProfitUsd: number;
  gasEstimate: string;
  gasCostEth: string;
  estimatedGasUsd?: number;
  score: DecisionScore;
  detectedAt: number;
  blockNumber: number;
  strategy?: "stablecoin_imbalance" | "bnb_base_pair" | "triangular";
  flashSource?: string;
  flashFeeBps?: number;
}

export interface PnLSnapshot {
  timestamp: number;
  totalProfitUsd: number;
  dailyProfitUsd: number;
  weeklyProfitUsd: number;
  totalTrades: number;
  successfulTrades: number;
  failedTrades: number;
  winRate: number;
  avgProfitPerTrade: number;
  bestTrade: number;
  worstTrade: number;
}

export interface PnLDataPoint {
  timestamp: number;
  cumProfitUsd: number;
  tradeProfit: number;
}

export interface SystemHealth {
  rpcLatencies: Record<string, number>;
  wsConnected: boolean;
  mempoolActive: boolean;
  lastBlockProcessed: number;
  blockDelay: number;
  uptime: number;
  errorsLast5Min: number;
  opportunitiesDetectedLast5Min: number;
  tradesExecutedLast5Min: number;
}

export interface LogEntry {
  level: string;
  message: string;
  data?: unknown;
  timestamp: number;
  source: string;
}
