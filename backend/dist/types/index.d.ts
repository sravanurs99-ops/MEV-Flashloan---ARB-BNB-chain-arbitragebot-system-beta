export type ChainId = 1 | 42161 | 56;
export interface ChainConfig {
    chainId: ChainId;
    name: string;
    rpcUrls: string[];
    wsUrls: string[];
    nativeCurrency: string;
    blockTime: number;
    aavePoolProvider: string;
    flashbotsRelay: string;
}
export type DEXProtocol = "uniswap_v2" | "uniswap_v3" | "sushiswap" | "curve" | "balancer" | "pancakeswap";
export interface DEXConfig {
    name: string;
    protocol: DEXProtocol;
    router: string;
    factory: string;
    quoter?: string;
    feeTiers?: number[];
    chainId: ChainId;
}
export interface PoolState {
    address: string;
    dex: string;
    token0: TokenInfo;
    token1: TokenInfo;
    reserve0: bigint;
    reserve1: bigint;
    sqrtPriceX96?: bigint;
    tick?: number;
    liquidity?: bigint;
    fee: number;
    lastUpdate: number;
    blockNumber: number;
}
export interface TokenInfo {
    address: string;
    symbol: string;
    decimals: number;
    chainId: ChainId;
}
export interface ArbitrageOpportunity {
    id: string;
    chainId: ChainId;
    tokenIn: TokenInfo;
    tokenOut: TokenInfo;
    path: SwapStep[];
    flashLoanAmount: bigint;
    expectedProfit: bigint;
    expectedProfitUsd: number;
    gasEstimate: bigint;
    gasCostEth: bigint;
    netProfitUsd: number;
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
    minAmountOut: bigint;
    priceImpact: number;
    poolAddress: string;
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
export interface GasEstimate {
    baseFee: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    gasLimit: bigint;
    totalCostWei: bigint;
    totalCostEth: number;
    totalCostUsd: number;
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
export interface BotConfig {
    minProfitUsd: number;
    minConfidence: number;
    maxTradeSize: bigint;
    minTradeSize: bigint;
    maxSlippageBps: number;
    maxGasPriceGwei: number;
    gasProfitMultiplier: number;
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
export type WSEventType = "OPPORTUNITY_DETECTED" | "TRADE_EXECUTED" | "TRADE_FAILED" | "POOL_UPDATE" | "GAS_UPDATE" | "SYSTEM_HEALTH" | "PNL_UPDATE" | "BOT_STATUS" | "LOG_ENTRY";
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
//# sourceMappingURL=index.d.ts.map