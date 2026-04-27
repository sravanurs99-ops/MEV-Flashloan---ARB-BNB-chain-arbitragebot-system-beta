import { ethers } from "ethers";
import { EventEmitter } from "events";
import { v4 as uuidv4 } from "uuid";
import {
  ArbitrageOpportunity, TradeRecord, ChainId, SwapStep,
} from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
import { FlashbotsRelay } from "./FlashbotsRelay";
import { GasOracle } from "./GasOracle";
import { DEX_CONFIGS } from "../config/config";
import logger from "../infrastructure/Logger";

const SRC = "FlashLoanExecutor";

// FlashArbitrage contract ABI — executeArbitrage function only
const CONTRACT_ABI = [
  `function executeArbitrage(
    (
      address flashLoanToken,
      uint256 flashLoanAmount,
      (
        address router,
        address tokenIn,
        address tokenOut,
        uint24 fee,
        bool isV3,
        uint256 minAmountOut
      )[] swapPath,
      bytes32 opportunityId,
      uint256 minProfit
    ) params
  ) external`,
];

interface ExecutionQueue {
  opportunity: ArbitrageOpportunity;
  resolve: (record: TradeRecord) => void;
  reject: (err: Error) => void;
  enqueued: number;
}

export class FlashLoanExecutor extends EventEmitter {
  private wallet: ethers.Wallet;
  private contracts = new Map<number, ethers.Contract>();
  private queue: ExecutionQueue[] = [];
  private executing = false;
  private activeCount = 0;
  private readonly maxConcurrent: number;

  constructor(
    privateKey: string,
    private contractAddresses: Record<ChainId, string>,
    private rpcManagers: Map<ChainId, RPCManager>,
    private flashbots: Map<ChainId, FlashbotsRelay>,
    private gasOracle: GasOracle,
    maxConcurrent = 3
  ) {
    super();
    this.maxConcurrent = maxConcurrent;
    this.wallet = new ethers.Wallet(privateKey);

    for (const [chainId, address] of Object.entries(contractAddresses) as [string, string][]) {
      if (!address) continue;
      const rpc = rpcManagers.get(Number(chainId) as ChainId);
      if (!rpc) continue;
      const signer = this.wallet.connect(rpc.getProvider());
      const contract = new ethers.Contract(address, CONTRACT_ABI, signer);
      this.contracts.set(Number(chainId), contract);
    }

    logger.info(SRC, `Executor ready`, { wallet: this.wallet.address, maxConcurrent });
  }

  updateContractAddress(chainId: ChainId, address: string): void {
    const rpc = this.rpcManagers.get(chainId);
    if (!rpc) return;
    const signer = this.wallet.connect(rpc.getProvider());
    this.contracts.set(chainId, new ethers.Contract(address, CONTRACT_ABI, signer));
    logger.info(SRC, `Contract address updated for chain ${chainId}: ${address}`);
  }

  // ── Public: enqueue a trade ────────────────────────────────────────────────
  enqueue(opportunity: ArbitrageOpportunity): Promise<TradeRecord> {
    return new Promise((resolve, reject) => {
      this.queue.push({ opportunity, resolve, reject, enqueued: Date.now() });
      this._drain();
    });
  }

  private async _drain(): Promise<void> {
    if (this.executing && this.activeCount >= this.maxConcurrent) return;

    const item = this.queue.shift();
    if (!item) return;

    this.activeCount++;
    this._executeWithRetry(item)
      .then(record => item.resolve(record))
      .catch(err => item.reject(err))
      .finally(() => {
        this.activeCount--;
        this._drain();
      });
  }

  // ── Core execution ─────────────────────────────────────────────────────────
  private async _executeWithRetry(item: ExecutionQueue, attempt = 1): Promise<TradeRecord> {
    const { opportunity } = item;
    const chainId = opportunity.chainId;

    const record: TradeRecord = {
      id: uuidv4(),
      opportunityId: opportunity.id,
      chainId,
      status: "pending",
      flashLoanToken: opportunity.tokenIn.address,
      flashLoanAmount: opportunity.flashLoanAmount,
      expectedProfit: opportunity.expectedProfit,
      score: opportunity.score,
      path: opportunity.path,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.emit("trade_start", record);

    try {
      // Check opportunity age
      const age = Date.now() - opportunity.detectedAt;
      if (age > 3_000) {
        throw new Error(`Opportunity expired (${age}ms old)`);
      }

      const contract = this.contracts.get(chainId);
      if (!contract) throw new Error(`No contract for chain ${chainId}`);

      const rpc = this.rpcManagers.get(chainId);
      if (!rpc) throw new Error(`No RPC for chain ${chainId}`);

      record.status = "simulating";
      record.updatedAt = Date.now();

      // Build transaction
      const { maxFeePerGas, maxPriorityFeePerGas } = await this.gasOracle.getGasParams(3);
      record.gasPrice = maxFeePerGas;

      // Resolve routers
      const swapPath = this._resolveRouters(opportunity.path, chainId);

      const params = {
        flashLoanToken: opportunity.tokenIn.address,
        flashLoanAmount: opportunity.flashLoanAmount,
        swapPath: swapPath.map(step => ({
          router:       step.router,
          tokenIn:      step.tokenIn.address,
          tokenOut:     step.tokenOut.address,
          fee:          step.fee * 100, // bps → pips for V3
          isV3:         step.isV3,
          minAmountOut: step.minAmountOut,
        })),
        opportunityId: ethers.id(opportunity.id).slice(0, 66),
        minProfit:     opportunity.expectedProfit / 2n, // 50% of expected as on-chain floor
      };

      // Encode tx
      const tx = await contract.executeArbitrage.populateTransaction(params, {
        maxFeePerGas,
        maxPriorityFeePerGas,
        gasLimit: opportunity.gasEstimate,
        type: 2,
      });

      const provider = rpc.getProvider();
      const nonce = await provider.getTransactionCount(this.wallet.address, "pending");
      tx.nonce = nonce;
      tx.chainId = BigInt(chainId);

      const signedTx = await this.wallet.signTransaction(tx);

      record.status = "bundling";
      record.updatedAt = Date.now();

      const currentBlock = await rpc.call(p => p.getBlockNumber());
      const relay = this.flashbots.get(chainId);

      const execStart = performance.now();

      if (relay) {
        // Flashbots path
        const submissions = await relay.sendBundle([signedTx], currentBlock + 1, {
          simulate: true,
          maxBlocks: 3,
        });
        record.bundleHash = submissions[0].bundleHash;
        record.status = "submitted";
        record.updatedAt = Date.now();

        // Wait for inclusion (up to 4 blocks)
        const included = await this._waitForInclusion(relay, submissions, chainId, rpc);
        if (included.included) {
          record.status = "included";
          record.txHash = included.txHash;
          record.blockNumber = included.blockNumber;
        } else {
          record.status = "failed";
          record.error = "Bundle not included in target blocks";
        }
      } else {
        // Public mempool fallback
        const txResponse = await provider.broadcastTransaction(signedTx);
        record.txHash = txResponse.hash;
        record.status = "submitted";
        record.updatedAt = Date.now();

        const receipt = await txResponse.wait(1);
        if (receipt?.status === 1) {
          record.status = "included";
          record.blockNumber = receipt.blockNumber;
          record.gasUsed = receipt.gasUsed;
        } else {
          record.status = "reverted";
          record.error = "Transaction reverted";
        }
      }

      record.executionTimeMs = Math.round(performance.now() - execStart);
      record.updatedAt = Date.now();

    } catch (err) {
      const error = err as Error;
      logger.error(SRC, `Execution failed (attempt ${attempt})`, { error: error.message });

      if (attempt < 2 && !error.message.includes("expired")) {
        return this._executeWithRetry(item, attempt + 1);
      }

      record.status = "failed";
      record.error = error.message;
      record.updatedAt = Date.now();
    }

    this.emit("trade_complete", record);
    return record;
  }

  private async _waitForInclusion(
    relay: FlashbotsRelay,
    submissions: Array<{ bundleHash: string; targetBlock: number }>,
    chainId: ChainId,
    rpc: RPCManager
  ): Promise<{ included: boolean; txHash?: string; blockNumber?: number }> {
    const chainConfig = { 1: 12_000, 42161: 500, 56: 3_000 } as Record<number, number>;
    const blockTime = chainConfig[chainId] ?? 5_000;
    const maxWait = blockTime * 5;
    const start = Date.now();

    while (Date.now() - start < maxWait) {
      for (const sub of submissions) {
        const result = await relay.checkBundleInclusion(sub.bundleHash);
        if (result.included) {
          return { included: true, blockNumber: result.blockNumber };
        }
      }
      await sleep(blockTime);
    }
    return { included: false };
  }

  private _resolveRouters(path: SwapStep[], chainId: number): SwapStep[] {
    return path.map(step => {
      if (step.router) return step;
      const dexConfig = DEX_CONFIGS.find(
        d => d.name === step.dex && d.chainId === chainId
      );
      return { ...step, router: dexConfig?.router ?? "" };
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}
