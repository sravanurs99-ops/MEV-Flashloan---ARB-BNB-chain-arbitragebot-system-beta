"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.APP_CONFIG = exports.TOKEN_LIST = exports.BOT_CONFIG = exports.DEX_CONFIGS = exports.CHAIN_CONFIGS = exports.CHAIN_PROFILES = void 0;
const dotenv = __importStar(require("dotenv"));
const path_1 = __importDefault(require("path"));
dotenv.config({ path: path_1.default.resolve(__dirname, "../../../.env") });
function optionalEnv(key, fallback) {
    return process.env[key] ?? fallback;
}
exports.CHAIN_PROFILES = {
    // Ethereum: gas $50–220/tx. Only hunt large opportunities.
    1: {
        minProfitUsd: 200,
        minConfidence: 0.78,
        maxGasPriceGwei: 100,
        gasProfitMultiplier: 3.0,
        flashbotsEnabled: true,
    },
    // Arbitrum: gas $0.50–2/tx. Medium opportunities viable.
    42161: {
        minProfitUsd: 10,
        minConfidence: 0.70,
        maxGasPriceGwei: 1,
        gasProfitMultiplier: 3.0,
        flashbotsEnabled: false, // no Flashbots on Arbitrum
    },
    // BSC: gas $0.20–1/tx. Small opportunities profitable.
    56: {
        minProfitUsd: 5,
        minConfidence: 0.65,
        maxGasPriceGwei: 5,
        gasProfitMultiplier: 3.0,
        flashbotsEnabled: false, // no Flashbots on BSC
    },
};
// ── Chain Configurations ───────────────────────────────────────────────────────
exports.CHAIN_CONFIGS = {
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
exports.DEX_CONFIGS = [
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
    // BSC
    {
        name: "pancakeswap_v2",
        protocol: "pancakeswap",
        router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
        factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
        chainId: 56,
    },
];
// ── Bot Config — reads .env overrides, falls back to CHAIN_PROFILES ──────────
// The active chain's CHAIN_PROFILE is merged at bot startup (see ArbitrageBot).
// .env values override profile defaults when explicitly set.
exports.BOT_CONFIG = {
    minProfitUsd: parseFloat(optionalEnv("MIN_PROFIT_USD", "10")),
    minConfidence: parseFloat(optionalEnv("MIN_CONFIDENCE", "0.72")),
    maxTradeSize: BigInt(optionalEnv("MAX_TRADE_SIZE_WEI", "50000000000000000000")), // 50 ETH
    minTradeSize: BigInt(optionalEnv("MIN_TRADE_SIZE_WEI", "100000000000000000")), // 0.1 ETH
    maxSlippageBps: parseInt(optionalEnv("MAX_SLIPPAGE_BPS", "50")), // 0.5%
    maxGasPriceGwei: parseInt(optionalEnv("MAX_GAS_PRICE_GWEI", "5")),
    gasProfitMultiplier: parseFloat(optionalEnv("GAS_PROFIT_MULTIPLIER", "3.0")),
    flashLoanPremiumBps: 9, // Aave V3 = 0.09%
    executionTimeoutMs: parseInt(optionalEnv("EXECUTION_TIMEOUT_MS", "3000")),
    opportunityTTLMs: parseInt(optionalEnv("OPPORTUNITY_TTL_MS", "2000")),
    simulationEnabled: optionalEnv("SIMULATION_ENABLED", "true") === "true",
    autoTradeEnabled: optionalEnv("AUTO_TRADE_ENABLED", "false") === "true",
    whitelistedTokens: (process.env.WHITELISTED_TOKENS || "").split(",").filter(Boolean),
    blacklistedTokens: (process.env.BLACKLISTED_TOKENS || "").split(",").filter(Boolean),
    maxConcurrentTrades: parseInt(optionalEnv("MAX_CONCURRENT_TRADES", "3")),
    riskLimitUsd: parseFloat(optionalEnv("RISK_LIMIT_USD", "10000")),
};
// ── Tokens ─────────────────────────────────────────────────────────────────────
exports.TOKEN_LIST = {
    ETH: {
        1: {
            WETH: { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", decimals: 18, chainId: 1 },
            USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", decimals: 6, chainId: 1 },
            USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT", decimals: 6, chainId: 1 },
            DAI: { address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", symbol: "DAI", decimals: 18, chainId: 1 },
            WBTC: { address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", symbol: "WBTC", decimals: 8, chainId: 1 },
            LINK: { address: "0x514910771AF9Ca656af840dff83E8264EcF986CA", symbol: "LINK", decimals: 18, chainId: 1 },
        },
        42161: {
            WETH: { address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", symbol: "WETH", decimals: 18, chainId: 42161 },
            USDC: { address: "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", symbol: "USDC", decimals: 6, chainId: 42161 },
            USDT: { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", symbol: "USDT", decimals: 6, chainId: 42161 },
            WBTC: { address: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", symbol: "WBTC", decimals: 8, chainId: 42161 },
        },
        56: {
            WBNB: { address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", symbol: "WBNB", decimals: 18, chainId: 56 },
            BUSD: { address: "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56", symbol: "BUSD", decimals: 18, chainId: 56 },
            USDT: { address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", decimals: 18, chainId: 56 },
            ETH: { address: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8", symbol: "ETH", decimals: 18, chainId: 56 },
        },
    },
};
// ── Application Config ────────────────────────────────────────────────────────
exports.APP_CONFIG = {
    port: parseInt(optionalEnv("PORT", "4000")),
    wsPort: parseInt(optionalEnv("WS_PORT", "4001")),
    logLevel: optionalEnv("LOG_LEVEL", "info"),
    activeChains: (process.env.ACTIVE_CHAINS || "1").split(",").map(Number),
    contractAddresses: {
        1: process.env.CONTRACT_ADDRESS_ETH || "",
        42161: process.env.CONTRACT_ADDRESS_ARB || "",
        56: process.env.CONTRACT_ADDRESS_BSC || "",
    },
    flashbotsSigningKey: process.env.FLASHBOTS_SIGNING_KEY || "",
    walletPrivateKey: process.env.WALLET_PRIVATE_KEY || "",
    alchemyApiKey: process.env.ALCHEMY_API_KEY || "",
    ethPriceApiUrl: optionalEnv("ETH_PRICE_API_URL", "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd"),
};
exports.default = {
    CHAIN_CONFIGS: exports.CHAIN_CONFIGS,
    DEX_CONFIGS: exports.DEX_CONFIGS,
    BOT_CONFIG: exports.BOT_CONFIG,
    TOKEN_LIST: exports.TOKEN_LIST,
    APP_CONFIG: exports.APP_CONFIG,
};
//# sourceMappingURL=config.js.map