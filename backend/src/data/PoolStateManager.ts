import { ethers } from "ethers";
import { EventEmitter } from "events";
import { PoolState, TokenInfo, DEXConfig, ChainId } from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
import logger from "../infrastructure/Logger";

const SRC = "PoolStateManager";

// ABI fragments — minimal interface for pool reads
const V2_PAIR_ABI = [
  "event Sync(uint112 reserve0, uint112 reserve1)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
];

const V3_POOL_ABI = [
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
];

const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

const V2_FACTORY_ABI = [
  "function getPair(address tokenA, address tokenB) view returns (address pair)",
  "event PairCreated(address indexed token0, address indexed token1, address pair, uint)",
];

const V3_FACTORY_ABI = [
  "function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)",
];

export class PoolStateManager extends EventEmitter {
  private pools = new Map<string, PoolState>();
  private contracts = new Map<string, ethers.Contract>();
  private tokenCache = new Map<string, TokenInfo>();
  private readonly chainId: ChainId;

  constructor(chainId: ChainId, private rpc: RPCManager) {
    super();
    this.chainId = chainId;
  }

  async init(dexConfigs: DEXConfig[], tokenPairs: [string, string][]): Promise<void> {
    logger.info(SRC, `Initialising pools for chain ${this.chainId}`);
    const provider = this.rpc.getProvider();
    const wsProvider = this.rpc.getWsProvider();

    for (const dex of dexConfigs) {
      if (dex.chainId !== this.chainId) continue;

      for (const [tokenA, tokenB] of tokenPairs) {
        try {
          // pancakeswap_v3 uses the same Uniswap V3 interface (slot0, liquidity, Swap events)
      if ((dex.protocol === "uniswap_v3" || dex.protocol === "pancakeswap_v3") && dex.feeTiers) {
            for (const fee of dex.feeTiers) {
              await this._initV3Pool(dex, tokenA, tokenB, fee, provider, wsProvider);
            }
          } else {
            await this._initV2Pool(dex, tokenA, tokenB, provider, wsProvider);
          }
        } catch (err) {
          // Pool may not exist for this pair — skip silently
        }
      }
    }

    logger.info(SRC, `Initialised ${this.pools.size} pools on chain ${this.chainId}`);
  }

  private async _initV2Pool(
    dex: DEXConfig,
    tokenA: string,
    tokenB: string,
    provider: ethers.JsonRpcProvider,
    wsProvider: ethers.WebSocketProvider | ethers.JsonRpcProvider
  ): Promise<void> {
    const factory = new ethers.Contract(dex.factory, V2_FACTORY_ABI, provider);
    const pairAddr: string = await factory.getPair(tokenA, tokenB);
    if (!pairAddr || pairAddr === ethers.ZeroAddress) return;

    // Use WS provider for the pair contract so events use WebSockets instead of HTTP polling
    const pair = new ethers.Contract(pairAddr, V2_PAIR_ABI, wsProvider);
    const [reserves, token0Addr, token1Addr] = await Promise.all([
      pair.getReserves(),
      pair.token0(),
      pair.token1(),
    ]);

    const [token0, token1] = await Promise.all([
      this._getTokenInfo(token0Addr, provider),
      this._getTokenInfo(token1Addr, provider),
    ]);

    const state: PoolState = {
      address: pairAddr,
      dex: dex.name,
      token0,
      token1,
      reserve0: reserves[0],
      reserve1: reserves[1],
      fee: dex.feeBps ?? 30, // use DEX-specific fee if set, else 0.3% default
      lastUpdate: Date.now(),
      blockNumber: 0,
    };

    this.pools.set(pairAddr.toLowerCase(), state);
    this.contracts.set(pairAddr.toLowerCase(), pair);

    // Subscribe to Sync events
    pair.on("Sync", (reserve0: bigint, reserve1: bigint, event: ethers.ContractEventPayload) => {
      this._onV2Sync(pairAddr, reserve0, reserve1, event.log.blockNumber);
    });

    logger.debug(SRC, `V2 pool ${dex.name} ${token0.symbol}/${token1.symbol} @ ${pairAddr}`);
  }

  private async _initV3Pool(
    dex: DEXConfig,
    tokenA: string,
    tokenB: string,
    fee: number,
    provider: ethers.JsonRpcProvider,
    wsProvider: ethers.WebSocketProvider | ethers.JsonRpcProvider
  ): Promise<void> {
    const factory = new ethers.Contract(dex.factory, V3_FACTORY_ABI, provider);
    const poolAddr: string = await factory.getPool(tokenA, tokenB, fee);
    if (!poolAddr || poolAddr === ethers.ZeroAddress) return;

    // Use WS provider for the pool contract so events use WebSockets
    const pool = new ethers.Contract(poolAddr, V3_POOL_ABI, wsProvider);
    const [slot0, liq, token0Addr, token1Addr] = await Promise.all([
      pool.slot0(),
      pool.liquidity(),
      pool.token0(),
      pool.token1(),
    ]);

    const [token0, token1] = await Promise.all([
      this._getTokenInfo(token0Addr, provider),
      this._getTokenInfo(token1Addr, provider),
    ]);

    const state: PoolState = {
      address: poolAddr,
      dex: dex.name,
      token0,
      token1,
      reserve0: BigInt(0), // Not applicable for V3
      reserve1: BigInt(0),
      sqrtPriceX96: slot0[0],
      tick: Number(slot0[1]),
      liquidity: liq,
      fee: fee / 100, // Convert to bps
      lastUpdate: Date.now(),
      blockNumber: 0,
    };

    this.pools.set(poolAddr.toLowerCase(), state);
    this.contracts.set(poolAddr.toLowerCase(), pool);

    // Subscribe to Swap events
    pool.on("Swap", (
      _sender: string,
      _recipient: string,
      _amount0: bigint,
      _amount1: bigint,
      sqrtPriceX96: bigint,
      liquidity: bigint,
      tick: number,
      event: ethers.ContractEventPayload
    ) => {
      this._onV3Swap(poolAddr, sqrtPriceX96, liquidity, tick, event.log.blockNumber);
    });

    logger.debug(SRC, `V3 pool ${dex.name} ${token0.symbol}/${token1.symbol} fee=${fee} @ ${poolAddr}`);
  }

  private _onV2Sync(
    poolAddr: string,
    reserve0: bigint,
    reserve1: bigint,
    blockNumber: number
  ): void {
    const key = poolAddr.toLowerCase();
    const state = this.pools.get(key);
    if (!state) return;

    state.reserve0 = reserve0;
    state.reserve1 = reserve1;
    state.lastUpdate = Date.now();
    state.blockNumber = blockNumber;

    this.emit("pool_update", state);
  }

  private _onV3Swap(
    poolAddr: string,
    sqrtPriceX96: bigint,
    liquidity: bigint,
    tick: number,
    blockNumber: number
  ): void {
    const key = poolAddr.toLowerCase();
    const state = this.pools.get(key);
    if (!state) return;

    state.sqrtPriceX96 = sqrtPriceX96;
    state.liquidity = liquidity;
    state.tick = tick;
    state.lastUpdate = Date.now();
    state.blockNumber = blockNumber;

    this.emit("pool_update", state);
  }

  private async _getTokenInfo(
    address: string,
    provider: ethers.JsonRpcProvider
  ): Promise<TokenInfo> {
    const key = address.toLowerCase();
    if (this.tokenCache.has(key)) return this.tokenCache.get(key)!;

    const erc20 = new ethers.Contract(address, ERC20_ABI, provider);
    const [symbol, decimals] = await Promise.all([
      erc20.symbol().catch(() => "UNKNOWN"),
      erc20.decimals().catch(() => 18),
    ]);

    const info: TokenInfo = { address, symbol, decimals: Number(decimals), chainId: this.chainId };
    this.tokenCache.set(key, info);
    return info;
  }

  // ── Public getters ────────────────────────────────────────────────────────────
  getAllPools(): PoolState[] {
    return Array.from(this.pools.values());
  }

  getPool(address: string): PoolState | undefined {
    return this.pools.get(address.toLowerCase());
  }

  getPoolsByTokenPair(tokenA: string, tokenB: string): PoolState[] {
    const a = tokenA.toLowerCase();
    const b = tokenB.toLowerCase();
    return Array.from(this.pools.values()).filter(p => {
      const t0 = p.token0.address.toLowerCase();
      const t1 = p.token1.address.toLowerCase();
      return (t0 === a && t1 === b) || (t0 === b && t1 === a);
    });
  }

  destroy(): void {
    for (const contract of this.contracts.values()) {
      contract.removeAllListeners();
    }
    this.contracts.clear();
    this.pools.clear();
  }
}
