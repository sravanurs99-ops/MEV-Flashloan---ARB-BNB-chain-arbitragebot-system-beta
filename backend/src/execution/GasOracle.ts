import { ethers } from "ethers";
import { GasEstimate } from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
import logger from "../infrastructure/Logger";

const SRC = "GasOracle";

// Per-operation gas costs (conservative estimates)
const GAS_COSTS = {
  base:         21_000n,
  flashLoan:   100_000n,
  aaveCallback:  50_000n,
  erc20Approve:  46_000n,
  erc20Transfer: 65_000n,
  v2Swap:       100_000n,
  v3Swap:       150_000n,
  safety:        50_000n,  // buffer
};

export class GasOracle {
  private cachedBaseFee: bigint = 0n;
  private lastFetchMs = 0;
  private readonly CACHE_TTL_MS = 3_000; // 3 s — matches block time approx

  constructor(private rpc: RPCManager) {}

  async getBaseFee(): Promise<bigint> {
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
    } catch (err) {
      logger.warn(SRC, "Failed to fetch base fee", err);
    }

    return this.cachedBaseFee || ethers.parseUnits("20", "gwei");
  }

  /**
   * Build EIP-1559 gas params with a competitive priority fee.
   * maxFeePerGas = baseFee * 2 + priorityFee  (generous upper bound)
   */
  async getGasParams(priorityGwei = 2): Promise<{
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
  }> {
    const baseFee = await this.getBaseFee();
    const maxPriorityFeePerGas = ethers.parseUnits(priorityGwei.toString(), "gwei");
    const maxFeePerGas = baseFee * 2n + maxPriorityFeePerGas;

    return { maxFeePerGas, maxPriorityFeePerGas };
  }

  /**
   * Estimate total gas for an arbitrage transaction.
   * @param swapHops - number of swap steps
   * @param includesV3 - whether any hop uses Uniswap V3
   */
  async estimateArbitrageGas(
    swapHops: number,
    includesV3 = false
  ): Promise<GasEstimate> {
    const baseFee = await this.getBaseFee();
    const { maxFeePerGas, maxPriorityFeePerGas } = await this.getGasParams(2);

    const swapCost = includesV3 ? GAS_COSTS.v3Swap : GAS_COSTS.v2Swap;
    const gasLimit =
      GAS_COSTS.base +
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
  async isGasAcceptable(maxGasPriceGwei: number): Promise<boolean> {
    const baseFee = await this.getBaseFee();
    const maxAcceptable = ethers.parseUnits(maxGasPriceGwei.toString(), "gwei");
    return baseFee <= maxAcceptable;
  }

  /**
   * Compute the minimum USD profit required for a trade to be worth executing.
   * Formula: gasCostUsd * multiplier
   * This is the primary profitability gate — static MIN_PROFIT_USD is only a floor.
   */
  async computeMinProfitUsd(
    swapHops: number,
    nativePriceUsd: number,
    multiplier: number,
    includesV3 = false
  ): Promise<number> {
    const gas = await this.estimateArbitrageGas(swapHops, includesV3);
    const gasCostUsd = gas.totalCostEth * nativePriceUsd;
    return gasCostUsd * multiplier;
  }

  /** Get base fee in gwei as a human-readable number */
  async getBaseFeeGwei(): Promise<number> {
    const baseFee = await this.getBaseFee();
    return Number(ethers.formatUnits(baseFee, "gwei"));
  }
}
