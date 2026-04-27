import { ethers } from "ethers";
import { EventEmitter } from "events";
import { PendingTransaction, DecodedMethod } from "../types";
import { RPCManager } from "../infrastructure/RPCManager";
import logger from "../infrastructure/Logger";

const SRC = "MempoolMonitor";

// Uniswap V2/V3 function selectors
const SELECTORS: Record<string, string> = {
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

export class MempoolMonitor extends EventEmitter {
  private provider: ethers.WebSocketProvider | ethers.JsonRpcProvider;
  private active = false;
  private pendingTxBuffer = new Map<string, PendingTransaction>();
  private processedCount = 0;
  private filteredCount = 0;

  constructor(private rpc: RPCManager) {
    super();
    this.provider = rpc.getWsProvider();
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    logger.info(SRC, "Starting mempool monitor");

    // Subscribe to pending transactions
    this.provider.on("pending", async (txHash: string) => {
      await this._processPendingTx(txHash);
    });

    // Use polling fallback if WS is unavailable
    logger.info(SRC, "Mempool monitor active");
  }

  stop(): void {
    this.active = false;
    this.provider.removeAllListeners("pending");
    logger.info(SRC, "Mempool monitor stopped");
  }

  private async _processPendingTx(txHash: string): Promise<void> {
    if (!this.active) return;
    if (this.pendingTxBuffer.has(txHash)) return;

    this.processedCount++;

    try {
      const raw = await this.rpc.call(p => p.getTransaction(txHash));
      if (!raw || !raw.to) return;

      // Fast pre-filter: only care about DEX interactions
      if (!raw.data || raw.data.length < 10) return;

      const selector = raw.data.slice(0, 10);
      const methodName = SELECTORS[selector];
      if (!methodName) return;

      this.filteredCount++;

      const tx: PendingTransaction = {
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
        const firstKey = this.pendingTxBuffer.keys().next().value!;
        this.pendingTxBuffer.delete(firstKey);
      }

      this.emit("pending_swap", tx);
    } catch {
      // Tx may have been mined already — ignore
    }
  }

  private _decodeMethod(methodName: string, data: string): DecodedMethod {
    try {
      switch (methodName) {
        case "swapExactTokensForTokens":
        case "swapTokensForExactTokens": {
          // (uint amountIn, uint amountOutMin, address[] path, address to, uint deadline)
          const iface = new ethers.Interface([
            "function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] path, address to, uint deadline)",
          ]);
          const decoded = iface.decodeFunctionData("swapExactTokensForTokens", data);
          return {
            name: methodName,
            params: {},
            tokenPath: decoded.path as string[],
            amountIn: decoded[0] as bigint,
            amountOutMin: decoded[1] as bigint,
            deadline: Number(decoded[4]),
          };
        }
        case "exactInputSingle": {
          const iface = new ethers.Interface([
            "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)",
          ]);
          const decoded = iface.decodeFunctionData("exactInputSingle", data);
          const p = decoded[0] as { tokenIn: string; tokenOut: string; amountIn: bigint; amountOutMinimum: bigint; deadline: bigint };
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
    } catch {
      return { name: methodName, params: {} };
    }
  }

  getStats(): { processed: number; filtered: number; bufferSize: number } {
    return {
      processed: this.processedCount,
      filtered: this.filteredCount,
      bufferSize: this.pendingTxBuffer.size,
    };
  }
}
