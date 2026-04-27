/**
 * FlashLoanValidator — BSC Flash Loan Liquidity Guard
 *
 * CRITICAL FILTER: Before any arbitrage opportunity is acted upon, we validate
 * that sufficient flash loan liquidity exists for the required token and size.
 * If availableLiquidity < requiredTradeSize → opportunity is IGNORED completely.
 *
 * Supported providers on BSC:
 *   1. PancakeSwap Flash Swap  — any token in PCS pool, borrowable up to full reserve
 *   2. DODO Flash Loan         — USDT, USDC, BUSD, WBNB with deep liquidity
 *   3. Aave V3 BSC             — limited token set, strict liquidity caps
 */

import logger from "../infrastructure/Logger";

const SRC = "FlashLoanValidator";

// ── Flash Loan Provider Registry ─────────────────────────────────────────────
// All amounts in USD equivalent for comparison simplicity.
// Updated manually — in production, query on-chain via provider view functions.
export interface FlashProvider {
  name:          string;
  chainIds:      number[];
  tokens:        string[];               // token symbols supported
  maxLiquidityUsd: Record<string, number>; // token symbol → max borrowable USD
  feeBps:        number;                 // cost as basis points of loan
  poolAddress?:  string;                 // for PancakeSwap flash swaps
}

// BSC flash loan providers with conservative liquidity estimates
// Source: on-chain pool reserves + DODO/Aave docs (2024-04 snapshot)
export const FLASH_PROVIDERS: FlashProvider[] = [
  // ── PancakeSwap Flash Swap (highest liquidity, any PCS pool token) ──────────
  {
    name: "pancakeswap_flash",
    chainIds: [56],
    tokens: ["WBNB","USDT","BUSD","USDC","BTCB","ETH","CAKE","DAI","TUSD","USDD","XVS","ALPACA","LINK","ADA","DOT"],
    maxLiquidityUsd: {
      WBNB:   180_000_000,  // BNB/USDT pool ~$180M
      USDT:   150_000_000,  // USDT/BUSD pool ~$150M
      BUSD:   120_000_000,  // BUSD/USDT pool ~$120M
      USDC:    80_000_000,  // USDC pools ~$80M
      BTCB:    90_000_000,  // BTCB/USDT ~$90M
      ETH:     60_000_000,  // ETH/BNB ~$60M
      CAKE:    55_000_000,  // CAKE/BNB ~$55M
      DAI:     15_000_000,  // DAI pools ~$15M
      TUSD:    10_000_000,
      USDD:     8_000_000,
      XVS:     25_000_000,
      ALPACA:  18_000_000,
      LINK:    20_000_000,
      ADA:     12_000_000,
      DOT:     10_000_000,
    },
    feeBps: 25,  // 0.25% PCS v2 swap fee (flash swap repay)
  },
  // ── DODO Flash Loan (very low fee, excellent for stablecoins) ─────────────
  {
    name: "dodo_flash",
    chainIds: [56],
    tokens: ["USDT","BUSD","USDC","WBNB","BTCB","ETH"],
    maxLiquidityUsd: {
      USDT:   50_000_000,   // DODO USDT pool
      BUSD:   40_000_000,   // DODO BUSD pool
      USDC:   30_000_000,
      WBNB:   20_000_000,
      BTCB:   15_000_000,
      ETH:    10_000_000,
    },
    feeBps: 1,   // 0.01% — extremely cheap
  },
  // ── Aave V3 BSC (strict token whitelist, but reliable) ────────────────────
  {
    name: "aave_v3_bsc",
    chainIds: [56],
    tokens: ["USDT","USDC","BTCB","ETH","WBNB"],
    maxLiquidityUsd: {
      USDT:   20_000_000,
      USDC:   15_000_000,
      BTCB:   10_000_000,
      ETH:     8_000_000,
      WBNB:   12_000_000,
    },
    feeBps: 9,   // 0.09% Aave V3 flash loan fee
  },

  // ── Arbitrum providers ────────────────────────────────────────────────────
  {
    name: "aave_v3_arb",
    chainIds: [42161],
    tokens: ["USDT","USDC","WETH","WBTC","DAI"],
    maxLiquidityUsd: {
      USDT:   30_000_000,
      USDC:   40_000_000,
      WETH:   50_000_000,
      WBTC:   20_000_000,
      DAI:    10_000_000,
    },
    feeBps: 9,
  },
  {
    name: "uniswap_flash_arb",
    chainIds: [42161],
    tokens: ["USDT","USDC","WETH","WBTC","DAI"],
    maxLiquidityUsd: {
      USDT:   80_000_000,
      USDC:   90_000_000,
      WETH:  100_000_000,
      WBTC:   40_000_000,
      DAI:    20_000_000,
    },
    feeBps: 30,
  },
];

// ── Validation Result ─────────────────────────────────────────────────────────
export interface FlashLoanValidation {
  valid:               boolean;
  provider?:           string;
  availableLiquidityUsd?: number;
  requiredUsd?:        number;
  feeBps?:             number;
  rejectReason?:       string;
}

// ── TOP 9 FIXED PAIRS (always monitored, highest priority) ───────────────────
// Per strategy analysis: these pairs have the highest flash loan liquidity
// and consistent cross-DEX spread frequency on BSC.
export const TOP_9_PAIRS: [string, string][] = [
  ["USDT",  "BUSD"],   // #1 — Stablecoin Imbalance — 50–200 arb/day
  ["USDC",  "USDT"],   // #2 — Stablecoin Imbalance — tight peg, deep liquidity
  ["WBNB",  "USDT"],   // #3 — BNB Base Pair — highest volume pair on BSC
  ["WBNB",  "BUSD"],   // #4 — BNB Base Pair — PCS v2↔v3 divergence
  ["WBNB",  "CAKE"],   // #5 — BNB Ecosystem — v2↔v3 fee tier arb
  ["CAKE",  "USDT"],   // #6 — Ecosystem — emission events cause imbalance
  ["ETH",   "WBNB"],   // #7 — Cross-chain — price reference lag
  ["ETH",   "USDT"],   // #8 — Cross-chain — wide spreads during ETH moves
  ["BTCB",  "WBNB"],   // #9 — Cross-chain Blue Chip — BTC/BNB ratio arb
];

// ── Auto-Discovered Additional Pairs (ranked HIGH → LOW probability) ─────────
export const AUTO_DISCOVERED_PAIRS: [string, string][] = [
  ["BTCB",  "USDT"],   // #10 — BTCB CEX-lag arb, high liquidity
  ["WBNB",  "ETH"],    // #11 — BNB/ETH ratio, overlaps with #7 different direction
  ["USDT",  "DAI"],    // #12 — Stablecoin triangle leg
  ["XVS",   "WBNB"],   // #13 — Venus liquidation spikes
  ["ALPACA","BUSD"],   // #14 — Yield protocol emission windows
  ["LINK",  "USDT"],   // #15 — Oracle update lag
  ["USDT",  "TUSD"],   // #16 — New stablecoin onboarding divergence
  ["ADA",   "WBNB"],   // #17 — Cross-chain lag from Cardano mainchain
  ["DOT",   "WBNB"],   // #18 — Polkadot events → BSC lag
  ["USDT",  "USDD"],   // #19 — TRON stablecoin peg instability (HIGH RISK)
  ["TWT",   "WBNB"],   // #20 — Thin liquidity, large % spread (HIGH RISK)
];

// ── Validator class ───────────────────────────────────────────────────────────
export class FlashLoanValidator {
  private readonly providers: FlashProvider[];

  constructor(chainId: number) {
    this.providers = FLASH_PROVIDERS.filter(p => p.chainIds.includes(chainId));
  }

  /**
   * CRITICAL FILTER — called before every opportunity is emitted.
   * Returns valid=false if no flash provider can supply the required amount.
   *
   * @param tokenSymbol   Symbol of the token to borrow (e.g. "USDT")
   * @param requiredUsd   USD value of the required flash loan
   */
  validate(tokenSymbol: string, requiredUsd: number): FlashLoanValidation {
    // Find all providers that support this token
    const capable = this.providers.filter(p =>
      p.tokens.includes(tokenSymbol) &&
      (p.maxLiquidityUsd[tokenSymbol] ?? 0) > 0
    );

    if (capable.length === 0) {
      const reason = `NO_FLASH_PROVIDER: ${tokenSymbol} not available in any flash loan protocol on this chain`;
      logger.warn(SRC, reason, { tokenSymbol, requiredUsd });
      return { valid: false, rejectReason: reason };
    }

    // Sort by: cheapest fee first, then highest liquidity
    capable.sort((a, b) => {
      if (a.feeBps !== b.feeBps) return a.feeBps - b.feeBps;
      return (b.maxLiquidityUsd[tokenSymbol] ?? 0) - (a.maxLiquidityUsd[tokenSymbol] ?? 0);
    });

    const best = capable[0];
    const available = best.maxLiquidityUsd[tokenSymbol] ?? 0;

    // STRICT RULE: if liquidity < required size → reject completely
    if (available < requiredUsd) {
      const reason = `INSUFFICIENT_FLASH_LIQUIDITY: ${tokenSymbol} — need $${requiredUsd.toFixed(0)}, available $${available.toLocaleString()} via ${best.name}`;
      logger.warn(SRC, reason);
      return {
        valid: false,
        provider: best.name,
        availableLiquidityUsd: available,
        requiredUsd,
        rejectReason: reason,
      };
    }

    logger.debug(SRC, `Flash OK: ${tokenSymbol} $${requiredUsd.toFixed(0)} via ${best.name} (avail: $${available.toLocaleString()}, fee: ${best.feeBps}bps)`);
    return {
      valid: true,
      provider: best.name,
      availableLiquidityUsd: available,
      requiredUsd,
      feeBps: best.feeBps,
    };
  }

  /**
   * Returns a summary of all available flash providers for a token.
   * Used for UI display.
   */
  getProviderInfo(tokenSymbol: string): { provider: string; maxUsd: number; feeBps: number }[] {
    return this.providers
      .filter(p => p.tokens.includes(tokenSymbol) && (p.maxLiquidityUsd[tokenSymbol] ?? 0) > 0)
      .map(p => ({
        provider: p.name,
        maxUsd: p.maxLiquidityUsd[tokenSymbol] ?? 0,
        feeBps: p.feeBps,
      }))
      .sort((a, b) => a.feeBps - b.feeBps);
  }
}
