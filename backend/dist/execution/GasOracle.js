"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GasOracle = void 0;
const ethers_1 = require("ethers");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "GasOracle";
// Per-operation gas costs (conservative estimates)
const GAS_COSTS = {
    base: 21000n,
    flashLoan: 100000n,
    aaveCallback: 50000n,
    erc20Approve: 46000n,
    erc20Transfer: 65000n,
    v2Swap: 100000n,
    v3Swap: 150000n,
    safety: 50000n, // buffer
};
class GasOracle {
    rpc;
    cachedBaseFee = 0n;
    lastFetchMs = 0;
    CACHE_TTL_MS = 3_000; // 3 s — matches block time approx
    constructor(rpc) {
        this.rpc = rpc;
    }
    async getBaseFee() {
        const now = Date.now();
        if (now - this.lastFetchMs < this.CACHE_TTL_MS && this.cachedBaseFee > 0n) {
            return this.cachedBaseFee;
        }
        try {
            const block = await this.rpc.call(p => p.getBlock("latest"));
            if (block?.baseFeePerGas) {
                this.cachedBaseFee = block.baseFeePerGas;
                this.lastFetchMs = now;
            }
        }
        catch (err) {
            Logger_1.default.warn(SRC, "Failed to fetch base fee", err);
        }
        return this.cachedBaseFee || ethers_1.ethers.parseUnits("20", "gwei");
    }
    /**
     * Build EIP-1559 gas params with a competitive priority fee.
     * maxFeePerGas = baseFee * 2 + priorityFee  (generous upper bound)
     */
    async getGasParams(priorityGwei = 2) {
        const baseFee = await this.getBaseFee();
        const maxPriorityFeePerGas = ethers_1.ethers.parseUnits(priorityGwei.toString(), "gwei");
        const maxFeePerGas = baseFee * 2n + maxPriorityFeePerGas;
        return { maxFeePerGas, maxPriorityFeePerGas };
    }
    /**
     * Estimate total gas for an arbitrage transaction.
     * @param swapHops - number of swap steps
     * @param includesV3 - whether any hop uses Uniswap V3
     */
    async estimateArbitrageGas(swapHops, includesV3 = false) {
        const baseFee = await this.getBaseFee();
        const { maxFeePerGas, maxPriorityFeePerGas } = await this.getGasParams(2);
        const swapCost = includesV3 ? GAS_COSTS.v3Swap : GAS_COSTS.v2Swap;
        const gasLimit = GAS_COSTS.base +
            GAS_COSTS.flashLoan +
            GAS_COSTS.aaveCallback +
            GAS_COSTS.erc20Approve * BigInt(swapHops) +
            swapCost * BigInt(swapHops) +
            GAS_COSTS.erc20Transfer +
            GAS_COSTS.safety;
        const totalCostWei = gasLimit * maxFeePerGas;
        const totalCostEth = Number(totalCostWei) / 1e18;
        return {
            baseFee,
            maxFeePerGas,
            maxPriorityFeePerGas,
            gasLimit,
            totalCostWei,
            totalCostEth,
            totalCostUsd: 0, // filled by caller when eth price is known
        };
    }
    /** Check if current gas price exceeds our configured maximum */
    async isGasAcceptable(maxGasPriceGwei) {
        const baseFee = await this.getBaseFee();
        const maxAcceptable = ethers_1.ethers.parseUnits(maxGasPriceGwei.toString(), "gwei");
        return baseFee <= maxAcceptable;
    }
    /**
     * Compute the minimum USD profit required for a trade to be worth executing.
     * Formula: gasCostUsd * multiplier
     * This is the primary profitability gate — static MIN_PROFIT_USD is only a floor.
     */
    async computeMinProfitUsd(swapHops, nativePriceUsd, multiplier, includesV3 = false) {
        const gas = await this.estimateArbitrageGas(swapHops, includesV3);
        const gasCostUsd = gas.totalCostEth * nativePriceUsd;
        return gasCostUsd * multiplier;
    }
    /** Get base fee in gwei as a human-readable number */
    async getBaseFeeGwei() {
        const baseFee = await this.getBaseFee();
        return Number(ethers_1.ethers.formatUnits(baseFee, "gwei"));
    }
}
exports.GasOracle = GasOracle;
//# sourceMappingURL=GasOracle.js.map