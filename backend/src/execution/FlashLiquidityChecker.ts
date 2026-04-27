import { ethers } from "ethers";
import { ChainId, FlashLiquidityResult } from "../types";
import { BSC_FLASH_SOURCES, FlashSource } from "../config/config";
import { RPCManager } from "../infrastructure/RPCManager";
import logger from "../infrastructure/Logger";

const SRC = "FlashLiquidityChecker";

// Per-token best flash source — updated every CACHE_TTL_MS
interface CacheEntry {
  source: string;
  maxBorrowable: bigint;
  feeBps: number;
  updatedAt: number;
}

// ABI fragments — just what we need
const ERC20_BALANCE_ABI = [
  "function balanceOf(address account) view returns (uint256)",
];

// Aave V3 Pool DataProvider — getReserveTokensAddresses returns aTokenAddress
const AAVE_DATA_PROVIDER_ABI = [
  "function getReserveTokensAddresses(address asset) view returns (address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress)",
];

// BSC Aave V3 Protocol Data Provider (not the pool)
const AAVE_BSC_DATA_PROVIDER = "0x41585C50524fb8c3899B43D7D797d9486AAc94DB";

export class FlashLiquidityChecker {
  private cache = new Map<string, CacheEntry>();
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  // 15 seconds = 5 BSC blocks — balances stay roughly constant over this window
  private readonly CACHE_TTL_MS = 15_000;

  // Minimum liquidity ratio we require over the requested amount (1.05 = 5% buffer)
  private readonly SAFETY_BUFFER = 1.05;

  constructor(
    private readonly rpc: RPCManager,
    private readonly chainId: ChainId,
  ) {}

  // ── Synchronous gate — called on every opportunity, must be instant ──────────
  // Returns the cheapest flash source that can cover requiredAmount + 5% buffer.
  check(tokenAddress: string, requiredAmount: bigint): FlashLiquidityResult {
    const key = tokenAddress.toLowerCase();
    const entry = this.cache.get(key);

    if (!entry) {
      return { available: false, source: "none", maxBorrowable: 0n, feeBps: 0 };
    }

    const needed = (requiredAmount * 10500n) / 10000n; // add 5% buffer
    if (entry.maxBorrowable < needed) {
      return {
        available: false,
        source: entry.source,
        maxBorrowable: entry.maxBorrowable,
        feeBps: entry.feeBps,
      };
    }

    return {
      available: true,
      source: entry.source,
      maxBorrowable: entry.maxBorrowable,
      feeBps: entry.feeBps,
    };
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────────
  async start(): Promise<void> {
    await this._refresh();
    this.refreshTimer = setInterval(() => { void this._refresh(); }, this.CACHE_TTL_MS);
    logger.info(SRC, `Flash liquidity checker started on chain ${this.chainId}`, {
      tokens: this.cache.size,
    });
  }

  stop(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  // ── Background refresh ────────────────────────────────────────────────────────
  private async _refresh(): Promise<void> {
    if (this.chainId !== 56) {
      // Only BSC flash sources are configured; on other chains use static estimates
      this._loadStaticEstimates();
      return;
    }

    const provider = this.rpc.getProvider();
    // Reset per-token best so we can re-select cheapest this cycle
    const bestPerToken = new Map<string, CacheEntry>();

    await Promise.allSettled(
      BSC_FLASH_SOURCES.map(async (source) => {
        try {
          const available = await this._queryAvailable(source, provider);
          const tokenKey = source.tokenAddress.toLowerCase();
          const existing = bestPerToken.get(tokenKey);

          // Prefer source with higher available liquidity; break ties by lower fee
          if (
            !existing ||
            available > existing.maxBorrowable ||
            (available === existing.maxBorrowable && source.feeBps < existing.feeBps)
          ) {
            bestPerToken.set(tokenKey, {
              source: source.name,
              maxBorrowable: available,
              feeBps: source.feeBps,
              updatedAt: Date.now(),
            });
          }
        } catch (err) {
          // On RPC failure: keep current cache entry if present, else use estimate
          const tokenKey = source.tokenAddress.toLowerCase();
          if (!bestPerToken.has(tokenKey) && !this.cache.has(tokenKey)) {
            bestPerToken.set(tokenKey, {
              source: source.name + "_est",
              maxBorrowable: source.estimatedMaxWei,
              feeBps: source.feeBps,
              updatedAt: Date.now(),
            });
          }
          logger.debug(SRC, `Flash liquidity query failed for ${source.name}`, err);
        }
      })
    );

    // Merge into cache
    for (const [key, entry] of bestPerToken) {
      this.cache.set(key, entry);
    }
  }

  private async _queryAvailable(
    source: FlashSource,
    provider: ethers.JsonRpcProvider,
  ): Promise<bigint> {
    const token = new ethers.Contract(source.tokenAddress, ERC20_BALANCE_ABI, provider);

    if (source.protocol === "aave_v3") {
      // Available liquidity = token balance in the aToken contract
      // We need aToken address from the Aave DataProvider
      const dataProvider = new ethers.Contract(
        AAVE_BSC_DATA_PROVIDER,
        AAVE_DATA_PROVIDER_ABI,
        provider,
      );
      const [aTokenAddress]: [string] = await dataProvider.getReserveTokensAddresses(
        source.tokenAddress,
      );
      if (!aTokenAddress || aTokenAddress === ethers.ZeroAddress) {
        return source.estimatedMaxWei;
      }
      return await token.balanceOf(aTokenAddress);
    }

    // PancakeSwap V2/V3: actual token balance in pool = available for flash swap
    return await token.balanceOf(source.poolAddress);
  }

  // Used for non-BSC chains where we have no live queries configured
  private _loadStaticEstimates(): void {
    if (this.cache.size > 0) return; // already loaded

    // Ethereum / Arbitrum — Aave V3 static estimates
    const ETH_SOURCES: Array<{ token: string; maxWei: bigint; source: string; feeBps: number }> = [
      // Ethereum
      { token: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", maxWei: 50_000n * 10n**18n, source: "aave_weth_est", feeBps: 9 },
      { token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", maxWei: 100_000_000n * 10n**6n,  source: "aave_usdc_est", feeBps: 9 },
      { token: "0xdAC17F958D2ee523a2206206994597C13D831ec7", maxWei: 80_000_000n * 10n**6n,   source: "aave_usdt_est", feeBps: 9 },
      // Arbitrum
      { token: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", maxWei: 20_000n * 10n**18n, source: "aave_weth_arb_est", feeBps: 9 },
      { token: "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", maxWei: 50_000_000n * 10n**6n, source: "aave_usdc_arb_est", feeBps: 9 },
    ];

    for (const s of ETH_SOURCES) {
      const key = s.token.toLowerCase();
      if (!this.cache.has(key)) {
        this.cache.set(key, {
          source: s.source,
          maxBorrowable: s.maxWei,
          feeBps: s.feeBps,
          updatedAt: Date.now(),
        });
      }
    }
  }

  // ── Debug helper ──────────────────────────────────────────────────────────────
  getSnapshot(): Record<string, { source: string; maxBorrowableEth: string; feeBps: number }> {
    const out: Record<string, { source: string; maxBorrowableEth: string; feeBps: number }> = {};
    for (const [token, entry] of this.cache) {
      out[token] = {
        source: entry.source,
        maxBorrowableEth: ethers.formatEther(entry.maxBorrowable),
        feeBps: entry.feeBps,
      };
    }
    return out;
  }
}
