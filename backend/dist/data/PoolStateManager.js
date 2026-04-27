"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PoolStateManager = void 0;
const ethers_1 = require("ethers");
const events_1 = require("events");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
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
class PoolStateManager extends events_1.EventEmitter {
    rpc;
    pools = new Map();
    contracts = new Map();
    tokenCache = new Map();
    chainId;
    constructor(chainId, rpc) {
        super();
        this.rpc = rpc;
        this.chainId = chainId;
    }
    // ── Initialise all pools for a set of DEX configs + token pairs ─────────────
    async init(dexConfigs, tokenPairs) {
        Logger_1.default.info(SRC, `Initialising pools for chain ${this.chainId}`);
        const provider = this.rpc.getProvider();
        for (const dex of dexConfigs) {
            if (dex.chainId !== this.chainId)
                continue;
            for (const [tokenA, tokenB] of tokenPairs) {
                try {
                    if (dex.protocol === "uniswap_v3" && dex.feeTiers) {
                        for (const fee of dex.feeTiers) {
                            await this._initV3Pool(dex, tokenA, tokenB, fee, provider);
                        }
                    }
                    else {
                        await this._initV2Pool(dex, tokenA, tokenB, provider);
                    }
                }
                catch (err) {
                    // Pool may not exist for this pair — skip silently
                }
            }
        }
        Logger_1.default.info(SRC, `Initialised ${this.pools.size} pools on chain ${this.chainId}`);
    }
    async _initV2Pool(dex, tokenA, tokenB, provider) {
        const factory = new ethers_1.ethers.Contract(dex.factory, V2_FACTORY_ABI, provider);
        const pairAddr = await factory.getPair(tokenA, tokenB);
        if (!pairAddr || pairAddr === ethers_1.ethers.ZeroAddress)
            return;
        const pair = new ethers_1.ethers.Contract(pairAddr, V2_PAIR_ABI, provider);
        const [reserves, token0Addr, token1Addr] = await Promise.all([
            pair.getReserves(),
            pair.token0(),
            pair.token1(),
        ]);
        const [token0, token1] = await Promise.all([
            this._getTokenInfo(token0Addr, provider),
            this._getTokenInfo(token1Addr, provider),
        ]);
        const state = {
            address: pairAddr,
            dex: dex.name,
            token0,
            token1,
            reserve0: reserves[0],
            reserve1: reserves[1],
            fee: 30, // 0.3% standard V2
            lastUpdate: Date.now(),
            blockNumber: 0,
        };
        this.pools.set(pairAddr.toLowerCase(), state);
        this.contracts.set(pairAddr.toLowerCase(), pair);
        // Subscribe to Sync events
        pair.on("Sync", (reserve0, reserve1, event) => {
            this._onV2Sync(pairAddr, reserve0, reserve1, event.log.blockNumber);
        });
        Logger_1.default.debug(SRC, `V2 pool ${dex.name} ${token0.symbol}/${token1.symbol} @ ${pairAddr}`);
    }
    async _initV3Pool(dex, tokenA, tokenB, fee, provider) {
        const factory = new ethers_1.ethers.Contract(dex.factory, V3_FACTORY_ABI, provider);
        const poolAddr = await factory.getPool(tokenA, tokenB, fee);
        if (!poolAddr || poolAddr === ethers_1.ethers.ZeroAddress)
            return;
        const pool = new ethers_1.ethers.Contract(poolAddr, V3_POOL_ABI, provider);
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
        const state = {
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
        pool.on("Swap", (_sender, _recipient, _amount0, _amount1, sqrtPriceX96, liquidity, tick, event) => {
            this._onV3Swap(poolAddr, sqrtPriceX96, liquidity, tick, event.log.blockNumber);
        });
        Logger_1.default.debug(SRC, `V3 pool ${dex.name} ${token0.symbol}/${token1.symbol} fee=${fee} @ ${poolAddr}`);
    }
    _onV2Sync(poolAddr, reserve0, reserve1, blockNumber) {
        const key = poolAddr.toLowerCase();
        const state = this.pools.get(key);
        if (!state)
            return;
        state.reserve0 = reserve0;
        state.reserve1 = reserve1;
        state.lastUpdate = Date.now();
        state.blockNumber = blockNumber;
        this.emit("pool_update", state);
    }
    _onV3Swap(poolAddr, sqrtPriceX96, liquidity, tick, blockNumber) {
        const key = poolAddr.toLowerCase();
        const state = this.pools.get(key);
        if (!state)
            return;
        state.sqrtPriceX96 = sqrtPriceX96;
        state.liquidity = liquidity;
        state.tick = tick;
        state.lastUpdate = Date.now();
        state.blockNumber = blockNumber;
        this.emit("pool_update", state);
    }
    async _getTokenInfo(address, provider) {
        const key = address.toLowerCase();
        if (this.tokenCache.has(key))
            return this.tokenCache.get(key);
        const erc20 = new ethers_1.ethers.Contract(address, ERC20_ABI, provider);
        const [symbol, decimals] = await Promise.all([
            erc20.symbol().catch(() => "UNKNOWN"),
            erc20.decimals().catch(() => 18),
        ]);
        const info = { address, symbol, decimals: Number(decimals), chainId: this.chainId };
        this.tokenCache.set(key, info);
        return info;
    }
    // ── Public getters ────────────────────────────────────────────────────────────
    getAllPools() {
        return Array.from(this.pools.values());
    }
    getPool(address) {
        return this.pools.get(address.toLowerCase());
    }
    getPoolsByTokenPair(tokenA, tokenB) {
        const a = tokenA.toLowerCase();
        const b = tokenB.toLowerCase();
        return Array.from(this.pools.values()).filter(p => {
            const t0 = p.token0.address.toLowerCase();
            const t1 = p.token1.address.toLowerCase();
            return (t0 === a && t1 === b) || (t0 === b && t1 === a);
        });
    }
    destroy() {
        for (const contract of this.contracts.values()) {
            contract.removeAllListeners();
        }
        this.contracts.clear();
        this.pools.clear();
    }
}
exports.PoolStateManager = PoolStateManager;
//# sourceMappingURL=PoolStateManager.js.map