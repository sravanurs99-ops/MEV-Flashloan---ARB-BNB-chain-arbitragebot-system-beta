"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FlashLoanExecutor = void 0;
const ethers_1 = require("ethers");
const events_1 = require("events");
const uuid_1 = require("uuid");
const config_1 = require("../config/config");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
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
class FlashLoanExecutor extends events_1.EventEmitter {
    contractAddresses;
    rpcManagers;
    flashbots;
    gasOracle;
    wallet;
    contracts = new Map();
    queue = [];
    executing = false;
    activeCount = 0;
    maxConcurrent;
    constructor(privateKey, contractAddresses, rpcManagers, flashbots, gasOracle, maxConcurrent = 3) {
        super();
        this.contractAddresses = contractAddresses;
        this.rpcManagers = rpcManagers;
        this.flashbots = flashbots;
        this.gasOracle = gasOracle;
        this.maxConcurrent = maxConcurrent;
        this.wallet = new ethers_1.ethers.Wallet(privateKey);
        for (const [chainId, address] of Object.entries(contractAddresses)) {
            if (!address)
                continue;
            const rpc = rpcManagers.get(Number(chainId));
            if (!rpc)
                continue;
            const signer = this.wallet.connect(rpc.getProvider());
            const contract = new ethers_1.ethers.Contract(address, CONTRACT_ABI, signer);
            this.contracts.set(Number(chainId), contract);
        }
        Logger_1.default.info(SRC, `Executor ready`, { wallet: this.wallet.address, maxConcurrent });
    }
    // ── Public: enqueue a trade ────────────────────────────────────────────────
    enqueue(opportunity) {
        return new Promise((resolve, reject) => {
            this.queue.push({ opportunity, resolve, reject, enqueued: Date.now() });
            this._drain();
        });
    }
    async _drain() {
        if (this.executing && this.activeCount >= this.maxConcurrent)
            return;
        const item = this.queue.shift();
        if (!item)
            return;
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
    async _executeWithRetry(item, attempt = 1) {
        const { opportunity } = item;
        const chainId = opportunity.chainId;
        const record = {
            id: (0, uuid_1.v4)(),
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
            if (!contract)
                throw new Error(`No contract for chain ${chainId}`);
            const rpc = this.rpcManagers.get(chainId);
            if (!rpc)
                throw new Error(`No RPC for chain ${chainId}`);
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
                    router: step.router,
                    tokenIn: step.tokenIn.address,
                    tokenOut: step.tokenOut.address,
                    fee: step.fee * 100, // bps → pips for V3
                    isV3: step.isV3,
                    minAmountOut: step.minAmountOut,
                })),
                opportunityId: ethers_1.ethers.id(opportunity.id).slice(0, 66),
                minProfit: opportunity.expectedProfit / 2n, // 50% of expected as on-chain floor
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
                }
                else {
                    record.status = "failed";
                    record.error = "Bundle not included in target blocks";
                }
            }
            else {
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
                }
                else {
                    record.status = "reverted";
                    record.error = "Transaction reverted";
                }
            }
            record.executionTimeMs = Math.round(performance.now() - execStart);
            record.updatedAt = Date.now();
        }
        catch (err) {
            const error = err;
            Logger_1.default.error(SRC, `Execution failed (attempt ${attempt})`, { error: error.message });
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
    async _waitForInclusion(relay, submissions, chainId, rpc) {
        const chainConfig = { 1: 12_000, 42161: 500, 56: 3_000 };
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
    _resolveRouters(path, chainId) {
        return path.map(step => {
            if (step.router)
                return step;
            const dexConfig = config_1.DEX_CONFIGS.find(d => d.name === step.dex && d.chainId === chainId);
            return { ...step, router: dexConfig?.router ?? "" };
        });
    }
}
exports.FlashLoanExecutor = FlashLoanExecutor;
function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}
//# sourceMappingURL=FlashLoanExecutor.js.map