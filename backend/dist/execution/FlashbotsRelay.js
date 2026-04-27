"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FlashbotsRelay = void 0;
const ethers_1 = require("ethers");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "FlashbotsRelay";
class FlashbotsRelay {
    rpc;
    authSigner;
    relayUrl;
    sentBundles = new Map();
    constructor(signingKey, relayUrl, rpc) {
        this.rpc = rpc;
        this.authSigner = new ethers_1.ethers.Wallet(signingKey);
        this.relayUrl = relayUrl;
        Logger_1.default.info(SRC, `Flashbots relay initialised`, { relay: relayUrl });
    }
    // ── Send a bundle to Flashbots ─────────────────────────────────────────────
    async sendBundle(signedTxs, targetBlockNumber, options = {}) {
        const { simulate = true, maxBlocks = 3 } = options;
        if (simulate) {
            const simResult = await this.simulateBundle(signedTxs, targetBlockNumber);
            if (simResult.firstRevert) {
                throw new Error(`Bundle simulation reverted: ${simResult.firstRevert}`);
            }
            Logger_1.default.info(SRC, "Bundle simulation passed", {
                coinbaseDiff: ethers_1.ethers.formatEther(simResult.coinbaseDiff),
                gasUsed: simResult.totalGasUsed,
            });
        }
        // Submit to multiple blocks for inclusion probability
        const submissions = [];
        for (let i = 0; i < maxBlocks; i++) {
            const blockNum = targetBlockNumber + i;
            const result = await this._sendBundleToRelay(signedTxs, blockNum);
            submissions.push({ bundleHash: result.bundleHash, targetBlock: blockNum });
            this.sentBundles.set(result.bundleHash, { blockNumber: blockNum, submittedAt: Date.now() });
            Logger_1.default.info(SRC, `Bundle submitted to block ${blockNum}`, { bundleHash: result.bundleHash });
        }
        return submissions;
    }
    // ── Simulate before sending ────────────────────────────────────────────────
    async simulateBundle(signedTxs, blockNumber) {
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
        const result = response.result;
        if (result.error)
            throw new Error(`Simulation error: ${result.error.message}`);
        return {
            bundleHash: result.bundleHash ?? "",
            coinbaseDiff: BigInt(result.coinbaseDiff ?? "0x0"),
            gasFees: BigInt(result.gasFees ?? "0x0"),
            results: result.results ?? [],
            totalGasUsed: result.totalGasUsed ?? 0,
            firstRevert: result.firstRevert,
        };
    }
    // ── Check if bundle was included ────────────────────────────────────────────
    async checkBundleInclusion(bundleHash) {
        const body = {
            jsonrpc: "2.0",
            id: 1,
            method: "flashbots_getBundleStats",
            params: [bundleHash, "latest"],
        };
        try {
            const response = await this._signedFetch(body);
            const stats = response.result;
            return {
                included: stats?.isHighPriority === true ||
                    (Array.isArray(stats?.consideredByBuilders) && stats.consideredByBuilders.length > 0),
            };
        }
        catch {
            return { included: false };
        }
    }
    // ── Private: relay communication ───────────────────────────────────────────
    async _sendBundleToRelay(signedTxs, blockNumber) {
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
        return response.result;
    }
    async _signedFetch(body) {
        const bodyStr = JSON.stringify(body);
        const signature = await this.authSigner.signMessage(ethers_1.ethers.id(bodyStr));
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
        return response.json();
    }
    get authAddress() {
        return this.authSigner.address;
    }
}
exports.FlashbotsRelay = FlashbotsRelay;
//# sourceMappingURL=FlashbotsRelay.js.map