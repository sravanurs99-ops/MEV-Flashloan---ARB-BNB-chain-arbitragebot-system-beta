// ethers v6 — BigNumber replaced by native bigint

// ── Chain ─────────────────────────────────────────────────────────────────────
export type ChainId = 1 | 42161 | 56; // Ethereum | Arbitrum | BSC

// ── Arbitrage strategy classification ─────────────────────────────────────────
export type ArbitrageStrategy =
  | "stablecoin_imbalance"   // USDT/BUSD/USDC spread between DEXes
  | "bnb_base_pair"          // BNB/X spread across DEXes
  | "triangular";            // A→B→C→A multi-hop

// ── Flash loan result ──────────────────────────────────────────────────────────
export interface FlashLiquidityResult {
  available: boolean;
  source: string;          // e.g. "pcv3_wbnb", "aave_usdt"
  maxBorrowable: bigint;   // raw token units
  feeBps: number;          // 1 = 0.01%, 9 = 0.09%, 25 = 0.25%
}

export interface ChainConfig {
  chainId: ChainId;
  name: string;
  rpcUrls: string[];
  wsUrls: string[];
  nativeCurrency: string;
  blockTime: number; // ms
  aavePoolProvider: string;
  flashbotsRelay: string;
}

// ── DEX ───────────────────────────────────────────────────────────────────────
export type DEXProtocol =
  | "uniswap_v2" | "uniswap_v3"
  | "sushiswap"
  | "curve" | "balancer"
  | "pancakeswap" | "pancakeswap_v3"
  | "biswap" | "apeswap" | "babyswap";

export interface DEXConfig {
  name: string;
  protocol: DEXProtocol;
  router: string;
  factory: string;
  quoter?: string;
  feeTiers?: number[]; // V3 only
  feeBps?: number;     // V2 swap fee override (default 30 = 0.3%)
  chainId: ChainId;
}

// ── Pool ──────────────────────────────────────────────────────────────────────
export interface PoolState {
  address: string;
  dex: string;
  token0: TokenInfo;
  token1: TokenInfo;
  reserve0: bigint;
  reserve1: bigint;
  sqrtPriceX96?: bigint;  // V3 only
  tick?: number;          // V3 only
  liquidity?: bigint;     // V3 only
  fee: number;            // bps
  lastUpdate: number;     // unix ms
  blockNumber: number;
}

export interface TokenInfo {
  address: string;
  symbol: string;
  decimals: number;
  chainId: ChainId;
}

// ── Arbitrage ─────────────────────────────────────────────────────────────────
export interface ArbitrageOpportunity {
  id: string;
  chainId: ChainId;
  strategy: ArbitrageStrategy;
  tokenIn: TokenInfo;
  tokenOut: TokenInfo;
  path: SwapStep[];
  flashLoanAmount: bigint;
  expectedProfit: bigint;
  expectedProfitUsd: number;
  gasEstimate: bigint;
  gasCostEth: bigint;
  netProfitUsd: number;
  estimatedGasUsd?: number;
  flashSource: string;              // which flash loan provider was selected
  flashFeeBps: number;              // cost of the flash loan
  flashMaxBorrowable: bigint;       // available at detection time
  score: DecisionScore;
  detectedAt: number;
  blockNumber: number;
}

export interface SwapStep {
  dex: string;
  router: string;
  tokenIn: TokenInfo;
  tokenOut: TokenInfo;
  fee: number;
  isV3: boolean;
  amountIn: bigint;
  expectedAmountOut: bigint;
  minAmountOut: bigint; // after slippage
  priceImpact: number;
  poolAddress: string;
}

// ── Decision Engine ───────────────────────────────────────────────────────────
export interface DecisionScore {
  overall: number;        // 0–1
  profitScore: number;    // 0–1
  liquidityScore: number; // 0–1
  slippageScore: number;  // 0–1
  gasScore: number;       // 0–1
  momentumScore: number;  // 0–1
  confidenceScore: number;// 0–1
  shouldExecute: boolean;
  rejectReason?: string;
}

// ── Trade ─────────────────────────────────────────────────────────────────────
export type TradeStatus = "pending" | "simulating" | "bundling" | "submitted" | "included" | "failed" | "reverted";

export interface TradeRecord {
  id: string;
  opportunityId: string;
  chainId: ChainId;
  txHash?: string;
  bundleHash?: string;
  status: TradeStatus;
  flashLoanToken: string;
  flashLoanAmount: bigint;
  expectedProfit: bigint;
  actualProfit?: bigint;
  gasUsed?: bigint;
  gasPrice?: bigint;
  gasCostEth?: bigint;
  executionTimeMs?: number;
  blockNumber?: number;
  score: DecisionScore;
  path: SwapStep[];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

// ── Mempool ───────────────────────────────────────────────────────────────────
export interface PendingTransaction {
  hash: string;
  from: string;
  to?: string;
  data: string;
  value: bigint;
  gasPrice?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce: number;
  type: number;
  decodedMethod?: DecodedMethod;
}

export interface DecodedMethod {
  name: string;
  params: Record<string, unknown>;
  dex?: string;
  tokenPath?: string[];
  amountIn?: bigint;
  amountOutMin?: bigint;
  deadline?: number;
}

// ── Gas ───────────────────────────────────────────────────────────────────────
export interface GasEstimate {
  baseFee: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  gasLimit: bigint;
  totalCostWei: bigint;
  totalCostEth: number;
  totalCostUsd: number;
}

// ── PnL ───────────────────────────────────────────────────────────────────────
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

// ── System Health ─────────────────────────────────────────────────────────────
export interface SystemHealth {
  rpcLatencies: Record<string, number>;
  wsConnected: boolean;
  mempoolActive: boolean;
  lastBlockProcessed: number;
  blockDelay: number;
  executionQueueDepth: number;
  uptime: number;
  errorsLast5Min: number;
  opportunitiesDetectedLast5Min: number;
  tradesExecutedLast5Min: number;
}

// ── Config ────────────────────────────────────────────────────────────────────
export interface BotConfig {
  minProfitUsd: number;
  minConfidence: number;
  maxTradeSize: bigint;
  minTradeSize: bigint;
  maxSlippageBps: number;
  maxGasPriceGwei: number;
  gasProfitMultiplier: number; // profit must be >= N × estimated gas cost
  flashLoanPremiumBps: number;
  executionTimeoutMs: number;
  opportunityTTLMs: number;
  simulationEnabled: boolean;
  autoTradeEnabled: boolean;
  whitelistedTokens: string[];
  blacklistedTokens: string[];
  maxConcurrentTrades: number;
  riskLimitUsd: number;
}

// ── WebSocket Events ──────────────────────────────────────────────────────────
export type WSEventType =
  | "OPPORTUNITY_DETECTED"
  | "TRADE_EXECUTED"
  | "TRADE_FAILED"
  | "POOL_UPDATE"
  | "GAS_UPDATE"
  | "SYSTEM_HEALTH"
  | "PNL_UPDATE"
  | "BOT_STATUS"
  | "LOG_ENTRY";

export interface WSEvent<T = unknown> {
  type: WSEventType;
  payload: T;
  timestamp: number;
}

export interface LogEntry {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  data?: unknown;
  timestamp: number;
  source: string;
}
