import * as dotenv from "dotenv";
import { BotConfig, ChainConfig, DEXConfig, ChainId, FlashLiquidityResult } from "../types";
import path from "path";
import fs from "fs";

// Resolve .env robustly — walk up from cwd until we find the file.
// This is necessary because tsx's __dirname is unreliable in watch mode.
function findEnvFile(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, ".env");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break; // filesystem root
    dir = parent;
  }
  // Last-resort: original __dirname-based path
  return path.resolve(__dirname, "../../../.env");
}

const envPath = findEnvFile();
const dotenvResult = dotenv.config({ path: envPath });
if (dotenvResult.error) {
  console.warn(`[config] dotenv could not load ${envPath}:`, dotenvResult.error.message);
} else {
  // Print which chains will be active so startup is easy to verify
  const chains = process.env.ACTIVE_CHAINS || "(not set — defaulting to 1)";
  console.log(`[config] Loaded .env from ${envPath}`);
  console.log(`[config] ACTIVE_CHAINS = ${chains}`);
}

function optionalEnv(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

// ── Per-chain profit/gas thresholds (realistic, not aspirational) ─────────────
export interface ChainProfile {
  minProfitUsd: number;
  minConfidence: number;
  maxGasPriceGwei: number;
  gasProfitMultiplier: number; // profit must be >= N × gas cost
  flashbotsEnabled: boolean;   // only viable on Ethereum
}

export const CHAIN_PROFILES: Record<ChainId, ChainProfile> = {
  // Ethereum: gas $50–220/tx. Only hunt large opportunities.
  1: {
    minProfitUsd:        200,
    minConfidence:       0.78,
    maxGasPriceGwei:     100,
    gasProfitMultiplier: 3.0,
    flashbotsEnabled:    true,
  },
  // Arbitrum: gas $0.50–2/tx. Medium opportunities viable.
  42161: {
    minProfitUsd:        10,
    minConfidence:       0.70,
    maxGasPriceGwei:     1,
    gasProfitMultiplier: 3.0,
    flashbotsEnabled:    false, // no Flashbots on Arbitrum
  },
  // BSC: gas ~$0.15–0.25/tx. Even $1 net is profitable.
  // Strategy: stablecoin imbalance + BNB base pair + triangular arb
  56: {
    minProfitUsd:        1,    // $1 min — BSC gas is cheap, viable at small profit
    minConfidence:       0.55, // lower threshold — stablecoin arbs have stable paths
    maxGasPriceGwei:     10,   // BSC normal range 5–10 gwei
    gasProfitMultiplier: 2.0,  // profit must be 2× gas cost (gas is small on BSC)
    flashbotsEnabled:    false, // no Flashbots on BSC
  },
};

// ── Chain Configurations ───────────────────────────────────────────────────────
export const CHAIN_CONFIGS: Record<ChainId, ChainConfig> = {
  1: {
    chainId: 1,
    name: "Ethereum",
    rpcUrls: [
      process.env.ETH_RPC_URL_1 || "",
      process.env.ETH_RPC_URL_2 || "",
      process.env.ETH_RPC_URL_3 || "",
    ].filter(Boolean),
    wsUrls: [
      process.env.ETH_WS_URL_1 || "",
      process.env.ETH_WS_URL_2 || "",
    ].filter(Boolean),
    nativeCurrency: "ETH",
    blockTime: 12_000,
    aavePoolProvider: "0x2f39d218133AFaB8F2B819B1066c7E434Ad94E9e",
    // Flashbots is only meaningful on Ethereum mainnet
    flashbotsRelay: "https://relay.flashbots.net",
  },
  42161: {
    chainId: 42161,
    name: "Arbitrum",
    rpcUrls: [
      process.env.ARB_RPC_URL_1 || "",
      process.env.ARB_RPC_URL_2 || "",
    ].filter(Boolean),
    wsUrls: [
      process.env.ARB_WS_URL_1 || "",
    ].filter(Boolean),
    nativeCurrency: "ETH",
    blockTime: 250,
    aavePoolProvider: "0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb",
    flashbotsRelay: "", // not supported on Arbitrum — uses sequencer
  },
  56: {
    chainId: 56,
    name: "BSC",
    rpcUrls: [
      process.env.BSC_RPC_URL_1 || "",
      process.env.BSC_RPC_URL_2 || "",
    ].filter(Boolean),
    wsUrls: [
      process.env.BSC_WS_URL_1 || "",
    ].filter(Boolean),
    nativeCurrency: "BNB",
    blockTime: 3_000,
    aavePoolProvider: "0xff75B6da14FfbbfD355Daf7a2731456b3562Ba6D",
    flashbotsRelay: "", // not supported on BSC
  },
};

// ── DEX Configurations ────────────────────────────────────────────────────────
export const DEX_CONFIGS: DEXConfig[] = [
  // Ethereum
  {
    name: "uniswap_v3",
    protocol: "uniswap_v3",
    router: "0xE592427A0AEce92De3Edee1F18E0157C05861564",
    factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
    feeTiers: [100, 500, 3000, 10000],
    chainId: 1,
  },
  {
    name: "uniswap_v2",
    protocol: "uniswap_v2",
    router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
    factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
    chainId: 1,
  },
  {
    name: "sushiswap",
    protocol: "sushiswap",
    router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
    factory: "0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac",
    chainId: 1,
  },
  // Arbitrum
  {
    name: "uniswap_v3_arb",
    protocol: "uniswap_v3",
    router: "0xE592427A0AEce92De3Edee1F18E0157C05861564",
    factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
    quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
    feeTiers: [100, 500, 3000, 10000],
    chainId: 42161,
  },
  {
    name: "sushiswap_arb",
    protocol: "sushiswap",
    router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
    factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
    chainId: 42161,
  },
  // ── BSC DEXs — PancakeSwap v2, PancakeSwap v3, Biswap, ApeSwap, Thena ───
  // Strategy: cross-DEX stablecoin imbalance + BNB base pair + triangular arb
  // PancakeSwap V2: 0.25% fee — deepest liquidity on BSC
  {
    name: "pancakeswap_v2",
    protocol: "uniswap_v2",
    router:  "0x10ED43C718714eb63d5aA57B78B54704E256024E",
    factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
    feeBps:  25,
    chainId: 56,
  },
  // PancakeSwap V3: 0.01–1% fee tiers — cheapest flash swap source
  {
    name: "pancakeswap_v3",
    protocol: "uniswap_v3",
    router:  "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4",
    factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
    quoter:  "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
    feeTiers: [100, 500, 2500, 10000],
    chainId: 56,
  },
  // Biswap: 0.1% fee — cheapest V2 on BSC, good for stablecoin arb
  {
    name: "biswap",
    protocol: "biswap",
    router:  "0x3a6d8cA21a1a8F400b3c67FB8F64EB5d62c2bfB7",
    factory: "0x858E3312ed3A876947EA49d572A7C42DE08af7EE",
    feeBps:  10,
    chainId: 56,
  },
  // ApeSwap: 0.2% fee — covers CAKE/BNB triangular routes
  {
    name: "apeswap",
    protocol: "apeswap",
    router:  "0xcF0feBd3f17CEf5b47b0cD257aCf6025c5BFf3b3",
    factory: "0x0841BD0B734E4F5853f0dD8d7Ea041c241fb0Da6",
    feeBps:  20,
    chainId: 56,
  },
  // BabySwap: 0.3% fee — covers BNB ecosystem triangular routes
  {
    name: "babyswap",
    protocol: "babyswap",
    router:  "0x325E343f1dE602396E256B67eFd1F61C3A6B38Bd",
    factory: "0x86407bEa2078ea5f5EB5A52B2caA963bC1F889Da",
    feeBps:  30,
    chainId: 56,
  },
];

// ── Bot Config — reads .env overrides, falls back to CHAIN_PROFILES ──────────
// The active chain's CHAIN_PROFILE is merged at bot startup (see ArbitrageBot).
// .env values override profile defaults when explicitly set.
export const BOT_CONFIG: BotConfig = {
  minProfitUsd:       parseFloat(optionalEnv("MIN_PROFIT_USD",    "10")),
  minConfidence:      parseFloat(optionalEnv("MIN_CONFIDENCE",    "0.72")),
  maxTradeSize:       BigInt(optionalEnv("MAX_TRADE_SIZE_WEI",    "50000000000000000000")), // 50 ETH
  minTradeSize:       BigInt(optionalEnv("MIN_TRADE_SIZE_WEI",    "100000000000000000")),   // 0.1 ETH
  maxSlippageBps:     parseInt(optionalEnv("MAX_SLIPPAGE_BPS",    "50")),   // 0.5%
  maxGasPriceGwei:    parseInt(optionalEnv("MAX_GAS_PRICE_GWEI",  "5")),
  gasProfitMultiplier:parseFloat(optionalEnv("GAS_PROFIT_MULTIPLIER", "3.0")),
  flashLoanPremiumBps: 9,  // Aave V3 = 0.09%
  executionTimeoutMs: parseInt(optionalEnv("EXECUTION_TIMEOUT_MS","3000")),
  opportunityTTLMs:   parseInt(optionalEnv("OPPORTUNITY_TTL_MS",  "2000")),
  simulationEnabled:  optionalEnv("SIMULATION_ENABLED",  "true")  === "true",
  autoTradeEnabled:   optionalEnv("AUTO_TRADE_ENABLED",  "false") === "true",
  whitelistedTokens:  (process.env.WHITELISTED_TOKENS || "").split(",").filter(Boolean),
  blacklistedTokens:  (process.env.BLACKLISTED_TOKENS || "").split(",").filter(Boolean),
  maxConcurrentTrades:parseInt(optionalEnv("MAX_CONCURRENT_TRADES","3")),
  riskLimitUsd:       parseFloat(optionalEnv("RISK_LIMIT_USD",    "10000")),
};

// ── Tokens ─────────────────────────────────────────────────────────────────────
export const TOKEN_LIST = {
  ETH: {
    1: {
      WETH: { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", decimals: 18, chainId: 1 as ChainId },
      USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", decimals: 6, chainId: 1 as ChainId },
      USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT", decimals: 6, chainId: 1 as ChainId },
      DAI:  { address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", symbol: "DAI", decimals: 18, chainId: 1 as ChainId },
      WBTC: { address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", symbol: "WBTC", decimals: 8, chainId: 1 as ChainId },
      LINK: { address: "0x514910771AF9Ca656af840dff83E8264EcF986CA", symbol: "LINK", decimals: 18, chainId: 1 as ChainId },
    },
    42161: {
      WETH: { address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", symbol: "WETH", decimals: 18, chainId: 42161 as ChainId },
      USDC: { address: "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", symbol: "USDC", decimals: 6, chainId: 42161 as ChainId },
      USDT: { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", symbol: "USDT", decimals: 6, chainId: 42161 as ChainId },
      WBTC: { address: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", symbol: "WBTC", decimals: 8, chainId: 42161 as ChainId },
    },
    // ── BSC Token List — covers all ranked pairs from strategy report ─────────
    // Tier 1: USDT/USDC, USDT/BUSD, BNB/USDT, BNB/BUSD
    // Tier 2: ETH/BNB, ETH/USDT, CAKE/USDT, BNB/CAKE
    // Auto-discovered: BTCB, XVS, ALPACA, LINK, DAI, TUSD, ADA, DOT
    56: {
      // ── Native & Wrapped ─────────────────────────────────────────────
      WBNB:  { address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", symbol: "WBNB",  decimals: 18, chainId: 56 as ChainId },

      // ── Stablecoins (Strategy 1: Stablecoin Imbalance Arb) ───────────
      USDT:  { address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT",  decimals: 18, chainId: 56 as ChainId },
      BUSD:  { address: "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56", symbol: "BUSD",  decimals: 18, chainId: 56 as ChainId },
      USDC:  { address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", symbol: "USDC",  decimals: 18, chainId: 56 as ChainId },
      DAI:   { address: "0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3", symbol: "DAI",   decimals: 18, chainId: 56 as ChainId },
      TUSD:  { address: "0x14016E85a25aeb13065688cAFB43044C2ef86784", symbol: "TUSD",  decimals: 18, chainId: 56 as ChainId },
      USDD:  { address: "0xd17479997F34dd9156Deef8F95A52D81D265be9c", symbol: "USDD",  decimals: 18, chainId: 56 as ChainId },

      // ── Cross-chain Blue Chips (Strategy 2: BNB Base Pair Arb) ───────
      ETH:   { address: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8", symbol: "ETH",   decimals: 18, chainId: 56 as ChainId },
      BTCB:  { address: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", symbol: "BTCB",  decimals: 18, chainId: 56 as ChainId },

      // ── BSC Ecosystem (Strategy 3: Triangular Arb) ───────────────────
      CAKE:  { address: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", symbol: "CAKE",  decimals: 18, chainId: 56 as ChainId },
      XVS:   { address: "0xcF6BB5389c92Bdda8a3747Ddb454cB7a64626C63", symbol: "XVS",   decimals: 18, chainId: 56 as ChainId },
      ALPACA:{ address: "0x8F0528cE5eF7B51152A59745bEfDD91D97091d2F", symbol: "ALPACA",decimals: 18, chainId: 56 as ChainId },
      LINK:  { address: "0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD", symbol: "LINK",  decimals: 18, chainId: 56 as ChainId },

      // ── Cross-chain Majors (Auto-discovered Tier) ─────────────────────
      ADA:   { address: "0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47", symbol: "ADA",   decimals: 18, chainId: 56 as ChainId },
      DOT:   { address: "0x7083609fCE4d1d8Dc0C979AAb8c869Ea2C873402", symbol: "DOT",   decimals: 18, chainId: 56 as ChainId },
      TWT:   { address: "0x4B0F1812e5Df2A09796481Ff14017e6005508003", symbol: "TWT",   decimals: 18, chainId: 56 as ChainId },
      FLOKI: { address: "0xfb5B838b6cfEEdC2873aB27866079AC55363D37E", symbol: "FLOKI", decimals: 9,  chainId: 56 as ChainId },
    },
  },
};

// ── Top 9 BSC pairs — always monitored first, highest priority ────────────────
// Ordered by strategy: stablecoin imbalance → BNB base → cross-chain
export const TOP_9_BSC_PAIRS: [string, string][] = [
  // Strategy 1: Stablecoin imbalance
  ["0x55d398326f99059fF775485246999027B3197955", "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56"], // USDT/BUSD
  ["0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", "0x55d398326f99059fF775485246999027B3197955"], // USDC/USDT
  // Strategy 2: BNB base pair
  ["0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", "0x55d398326f99059fF775485246999027B3197955"], // BNB/USDT
  ["0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56"], // BNB/BUSD
  ["0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82"], // BNB/CAKE
  ["0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", "0x55d398326f99059fF775485246999027B3197955"], // CAKE/USDT
  // Strategy 3: Cross-chain
  ["0x2170Ed0880ac9A755fd29B2688956BD959F933F8", "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c"], // ETH/BNB
  ["0x2170Ed0880ac9A755fd29B2688956BD959F933F8", "0x55d398326f99059fF775485246999027B3197955"], // ETH/USDT
  ["0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c"], // BTCB/BNB
];

// ── Flash Liquidity Sources — BSC ──────────────────────────────────────────────
// Ordered: cheapest fee first. FlashLiquidityChecker selects best per token.
// estimatedMaxWei = soft cap (actual varies with pool utilisation)
export interface FlashSource {
  name: string;
  protocol: "pancakeswap_v3" | "pancakeswap_v2" | "aave_v3" | "dodo";
  tokenAddress: string;
  poolAddress: string;   // contract whose token balance = available flash liquidity
  feeBps: number;
  estimatedMaxWei: bigint;
}

export const BSC_FLASH_SOURCES: FlashSource[] = [
  // PancakeSwap V3 WBNB/USDT 0.01% pool — cheapest, largest
  {
    name: "pcv3_wbnb",
    protocol: "pancakeswap_v3",
    tokenAddress: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    poolAddress:  "0x36696169C63e42cd08ce11f5deeBbCeBae652050",
    feeBps: 1,
    estimatedMaxWei: 266_666n * 10n ** 18n, // ~100K BNB ($30M @ $300/BNB)
  },
  {
    name: "pcv3_usdt",
    protocol: "pancakeswap_v3",
    tokenAddress: "0x55d398326f99059fF775485246999027B3197955",
    poolAddress:  "0x36696169C63e42cd08ce11f5deeBbCeBae652050",
    feeBps: 1,
    estimatedMaxWei: 50_000_000n * 10n ** 18n, // $50M USDT
  },
  // Aave V3 BSC — 0.09% fee, stable max
  {
    name: "aave_usdt",
    protocol: "aave_v3",
    tokenAddress: "0x55d398326f99059fF775485246999027B3197955",
    poolAddress:  "0x6807dc923806fE8Fd134338EABCA509979a7e0cB",
    feeBps: 9,
    estimatedMaxWei: 30_000_000n * 10n ** 18n, // $30M USDT
  },
  {
    name: "aave_usdc",
    protocol: "aave_v3",
    tokenAddress: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    poolAddress:  "0x6807dc923806fE8Fd134338EABCA509979a7e0cB",
    feeBps: 9,
    estimatedMaxWei: 8_000_000n * 10n ** 18n, // $8M USDC
  },
  {
    name: "aave_eth",
    protocol: "aave_v3",
    tokenAddress: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8",
    poolAddress:  "0x6807dc923806fE8Fd134338EABCA509979a7e0cB",
    feeBps: 9,
    estimatedMaxWei: 5_000n * 10n ** 18n, // ~5000 ETH ($15M @ $3000)
  },
  {
    name: "aave_btcb",
    protocol: "aave_v3",
    tokenAddress: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c",
    poolAddress:  "0x6807dc923806fE8Fd134338EABCA509979a7e0cB",
    feeBps: 9,
    estimatedMaxWei: 200n * 10n ** 18n, // ~200 BTCB ($12M @ $60K)
  },
  // PancakeSwap V2 — 0.25% but massive WBNB depth fallback
  {
    name: "pcv2_wbnb",
    protocol: "pancakeswap_v2",
    tokenAddress: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    poolAddress:  "0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE", // WBNB/USDT V2
    feeBps: 25,
    estimatedMaxWei: 266_666n * 10n ** 18n,
  },
  {
    name: "pcv2_usdt",
    protocol: "pancakeswap_v2",
    tokenAddress: "0x55d398326f99059fF775485246999027B3197955",
    poolAddress:  "0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE",
    feeBps: 25,
    estimatedMaxWei: 80_000_000n * 10n ** 18n,
  },
  {
    name: "pcv2_busd",
    protocol: "pancakeswap_v2",
    tokenAddress: "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56",
    poolAddress:  "0x58F876857a02D6762E0101bb5C46A8c1ED44Dc16", // WBNB/BUSD V2
    feeBps: 25,
    estimatedMaxWei: 20_000_000n * 10n ** 18n,
  },
];

// ── Application Config ────────────────────────────────────────────────────────
export const APP_CONFIG = {
  port: parseInt(optionalEnv("PORT", "4000")),
  wsPort: parseInt(optionalEnv("WS_PORT", "4001")),
  logLevel: optionalEnv("LOG_LEVEL", "info"),
  activeChains: (process.env.ACTIVE_CHAINS || "1")
    .split(",")
    .map(s => Number(s.trim()))
    .filter(n => !isNaN(n) && n > 0) as ChainId[],
  contractAddresses: {
    1:     process.env.CONTRACT_ADDRESS_ETH || "",
    42161: process.env.CONTRACT_ADDRESS_ARB || "",
    56:    process.env.CONTRACT_ADDRESS_BSC || "",
  } as Record<ChainId, string>,
  flashbotsSigningKey: process.env.FLASHBOTS_SIGNING_KEY || "",
  walletPrivateKey: process.env.WALLET_PRIVATE_KEY || "",

  // ── Etherscan API V2 ──────────────────────────────────────────────────────
  // One key covers ETH (1), ARB (42161), BSC (56), and 60+ other EVM chains.
  // Docs: https://docs.etherscan.io/etherscan-v2
  etherscanApiKey: process.env.ETHERSCAN_API_KEY || "",

  ethPriceApiUrl: optionalEnv("ETH_PRICE_API_URL", "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd"),
};

/**
 * Build an Etherscan API V2 request URL for any supported EVM chain.
 *
 * Example – fetch BNB Smart Chain token transfers:
 *   etherscanUrl(56, "account", "tokentx", { address: "0x..." })
 *   // → https://api.etherscan.io/v2/api?chainid=56&module=account&action=tokentx&address=0x...&apikey=YOUR_KEY
 *
 * Supported chainIds: 1 (ETH), 42161 (ARB), 56 (BSC), and 60+ others.
 */
export function etherscanUrl(
  chainId: number,
  module: string,
  action: string,
  params: Record<string, string> = {}
): string {
  const qs = new URLSearchParams({
    chainid: String(chainId),
    module,
    action,
    ...params,
    ...(APP_CONFIG.etherscanApiKey ? { apikey: APP_CONFIG.etherscanApiKey } : {}),
  });
  return `https://api.etherscan.io/v2/api?${qs.toString()}`;
}

export default {
  CHAIN_CONFIGS,
  DEX_CONFIGS,
  BOT_CONFIG,
  TOKEN_LIST,
  APP_CONFIG,
};
