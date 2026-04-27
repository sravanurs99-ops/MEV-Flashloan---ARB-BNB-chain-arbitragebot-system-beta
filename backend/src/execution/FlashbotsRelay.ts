import { ethers } from "ethers";
import { RPCManager } from "../infrastructure/RPCManager";
import logger from "../infrastructure/Logger";

const SRC = "FlashbotsRelay";

interface BundleTransaction {
  signedTransaction: string;
  hash?: string;
}

interface BundleRequest {
  txs: string[];
  blockNumber: string;   // hex
  minTimestamp?: number;
  maxTimestamp?: number;
  revertingTxHashes?: string[];
}

interface BundleResponse {
  bundleHash: string;
  results?: Array<{ txHash: string; error?: string }>;
}

interface SimulationResult {
  bundleHash: string;
  coinbaseDiff: bigint;
  gasFees: bigint;
  results: Array<{
    txHash: string;
    gasUsed: number;
    revert?: string;
    value: string;
  }>;
  totalGasUsed: number;
  firstRevert?: string;
}

export class FlashbotsRelay {
  private readonly authSigner: ethers.Wallet;
  private readonly relayUrl: string;
  private sentBundles = new Map<string, { blockNumber: number; submittedAt: number }>();

  constructor(
    signingKey: string,
    relayUrl: string,
    private rpc: RPCManager
  ) {
    this.authSigner = new ethers.Wallet(signingKey);
    this.relayUrl = relayUrl;
    logger.info(SRC, `Flashbots relay initialised`, { relay: relayUrl });
  }

  // ── Send a bundle to Flashbots ─────────────────────────────────────────────
  async sendBundle(
    signedTxs: string[],
    targetBlockNumber: number,
    options: { simulate?: boolean; maxBlocks?: number } = {}
  ): Promise<{ bundleHash: string; targetBlock: number }[]> {
    const { simulate = true, maxBlocks = 3 } = options;

    if (simulate) {
      const simResult = await this.simulateBundle(signedTxs, targetBlockNumber);
      if (simResult.firstRevert) {
        throw new Error(`Bundle simulation reverted: ${simResult.firstRevert}`);
      }
      logger.info(SRC, "Bundle simulation passed", {
        coinbaseDiff: ethers.formatEther(simResult.coinbaseDiff),
        gasUsed: simResult.totalGasUsed,
      });
    }

    // Submit to multiple blocks for inclusion probability
    const submissions: Array<{ bundleHash: string; targetBlock: number }> = [];
    for (let i = 0; i < maxBlocks; i++) {
      const blockNum = targetBlockNumber + i;
      const result = await this._sendBundleToRelay(signedTxs, blockNum);
      submissions.push({ bundleHash: result.bundleHash, targetBlock: blockNum });
      this.sentBundles.set(result.bundleHash, { blockNumber: blockNum, submittedAt: Date.now() });
      logger.info(SRC, `Bundle submitted to block ${blockNum}`, { bundleHash: result.bundleHash });
    }

    return submissions;
  }

  // ── Simulate before sending ────────────────────────────────────────────────
  async simulateBundle(signedTxs: string[], blockNumber: number): Promise<SimulationResult> {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_callBundle",
      params: [
        {
          txs: signedTxs,
          blockNumber: `0x${blockNumber.toString(16)}`,
          stateBlockNumber: "latest",
        },
      ],
    };

    const response = await this._signedFetch(body);
    const result = response.result as {
      error?: { message: string };
      bundleHash?: string;
      coinbaseDiff?: string;
      gasFees?: string;
      results?: SimulationResult["results"];
      totalGasUsed?: number;
      firstRevert?: string;
    };

    if (result.error) throw new Error(`Simulation error: ${result.error.message}`);

    return {
      bundleHash:    result.bundleHash   ?? "",
      coinbaseDiff:  BigInt(result.coinbaseDiff ?? "0x0"),
      gasFees:       BigInt(result.gasFees      ?? "0x0"),
      results:       result.results      ?? [],
      totalGasUsed:  result.totalGasUsed ?? 0,
      firstRevert:   result.firstRevert,
    };
  }

  // ── Check if bundle was included ────────────────────────────────────────────
  async checkBundleInclusion(bundleHash: string): Promise<{
    included: boolean;
    blockNumber?: number;
  }> {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "flashbots_getBundleStats",
      params: [bundleHash, "latest"],
    };

    try {
      const response = await this._signedFetch(body);
      const stats = response.result as {
        isHighPriority?: boolean;
        consideredByBuilders?: unknown[];
      } | null;
      return {
        included: stats?.isHighPriority === true ||
          (Array.isArray(stats?.consideredByBuilders) && stats.consideredByBuilders.length > 0),
      };
    } catch {
      return { included: false };
    }
  }

  // ── Private: relay communication ───────────────────────────────────────────
  private async _sendBundleToRelay(
    signedTxs: string[],
    blockNumber: number
  ): Promise<BundleResponse> {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_sendBundle",
      params: [
        {
          txs: signedTxs,
          blockNumber: `0x${blockNumber.toString(16)}`,
        },
      ],
    };

    const response = await this._signedFetch(body);
    if (response.error) {
      throw new Error(`Bundle submission failed: ${JSON.stringify(response.error)}`);
    }
    return response.result as BundleResponse;
  }

  private async _signedFetch(body: object): Promise<{ result: unknown; error?: { message: string } }> {
    const bodyStr = JSON.stringify(body);
    const signature = await this.authSigner.signMessage(ethers.id(bodyStr));

    const response = await fetch(this.relayUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Flashbots-Signature": `${this.authSigner.address}:${signature}`,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(5_000),
    });

    if (!response.ok) {
      throw new Error(`Flashbots relay HTTP ${response.status}: ${await response.text()}`);
    }

    return response.json() as Promise<{ result: unknown; error?: { message: string } }>;
  }

  get authAddress(): string {
    return this.authSigner.address;
  }
}
