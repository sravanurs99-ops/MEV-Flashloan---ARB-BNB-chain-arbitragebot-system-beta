"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MempoolMonitor = void 0;
const ethers_1 = require("ethers");
const events_1 = require("events");
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const SRC = "MempoolMonitor";
// Uniswap V2/V3 function selectors
const SELECTORS = {
    "0x7ff36ab5": "swapExactETHForTokens",
    "0x18cbafe5": "swapExactTokensForETH",
    "0x38ed1739": "swapExactTokensForTokens",
    "0x8803dbee": "swapTokensForExactTokens",
    "0x414bf389": "exactInputSingle",
    "0xc04b8d59": "exactInput",
    "0xdb3e2198": "exactOutputSingle",
    "0x09b81346": "exactOutput",
    "0x5ae401dc": "multicall",
};
// Large swap threshold in ETH-equivalent
const MIN_SWAP_VALUE_ETH = 10;
class MempoolMonitor extends events_1.EventEmitter {
    rpc;
    provider;
    active = false;
    pendingTxBuffer = new Map();
    processedCount = 0;
    filteredCount = 0;
    constructor(rpc) {
        super();
        this.rpc = rpc;
        this.provider = rpc.getWsProvider();
    }
    start() {
        if (this.active)
            return;
        this.active = true;
        Logger_1.default.info(SRC, "Starting mempool monitor");
        // Subscribe to pending transactions
        this.provider.on("pending", async (txHash) => {
            await this._processPendingTx(txHash);
        });
        // Use polling fallback if WS is unavailable
        Logger_1.default.info(SRC, "Mempool monitor active");
    }
    stop() {
        this.active = false;
        this.provider.removeAllListeners("pending");
        Logger_1.default.info(SRC, "Mempool monitor stopped");
    }
    async _processPendingTx(txHash) {
        if (!this.active)
            return;
        if (this.pendingTxBuffer.has(txHash))
            return;
        this.processedCount++;
        try {
            const raw = await this.rpc.call(p => p.getTransaction(txHash));
            if (!raw || !raw.to)
                return;
            // Fast pre-filter: only care about DEX interactions
            if (!raw.data || raw.data.length < 10)
                return;
            const selector = raw.data.slice(0, 10);
            const methodName = SELECTORS[selector];
            if (!methodName)
                return;
            this.filteredCount++;
            const tx = {
                hash: txHash,
                from: raw.from,
                to: raw.to,
                data: raw.data,
                value: raw.value,
                gasPrice: raw.gasPrice ?? undefined,
                maxFeePerGas: raw.maxFeePerGas ?? undefined,
                maxPriorityFeePerGas: raw.maxPriorityFeePerGas ?? undefined,
                nonce: raw.nonce,
                type: raw.type ?? 0,
                decodedMethod: this._decodeMethod(methodName, raw.data),
            };
            this.pendingTxBuffer.set(txHash, tx);
            // Evict old entries
            if (this.pendingTxBuffer.size > 10_000) {
                const firstKey = this.pendingTxBuffer.keys().next().value;
                this.pendingTxBuffer.delete(firstKey);
            }
            this.emit("pending_swap", tx);
        }
        catch {
            // Tx may have been mined already — ignore
        }
    }
    _decodeMethod(methodName, data) {
        try {
            switch (methodName) {
                case "swapExactTokensForTokens":
                case "swapTokensForExactTokens": {
                    // (uint amountIn, uint amountOutMin, address[] path, address to, uint deadline)
                    const iface = new ethers_1.ethers.Interface([
                        "function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] path, address to, uint deadline)",
                    ]);
                    const decoded = iface.decodeFunctionData("swapExactTokensForTokens", data);
                    return {
                        name: methodName,
                        params: {},
                        tokenPath: decoded.path,
                        amountIn: decoded[0],
                        amountOutMin: decoded[1],
                        deadline: Number(decoded[4]),
                    };
                }
                case "exactInputSingle": {
                    const iface = new ethers_1.ethers.Interface([
                        "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)",
                    ]);
                    const decoded = iface.decodeFunctionData("exactInputSingle", data);
                    const p = decoded[0];
                    return {
                        name: methodName,
                        params: {},
                        tokenPath: [p.tokenIn, p.tokenOut],
                        amountIn: p.amountIn,
                        amountOutMin: p.amountOutMinimum,
                        deadline: Number(p.deadline),
                    };
                }
                default:
                    return { name: methodName, params: {} };
            }
        }
        catch {
            return { name: methodName, params: {} };
        }
    }
    getStats() {
        return {
            processed: this.processedCount,
            filtered: this.filteredCount,
            bufferSize: this.pendingTxBuffer.size,
        };
    }
}
exports.MempoolMonitor = MempoolMonitor;
//# sourceMappingURL=MempoolMonitor.js.map