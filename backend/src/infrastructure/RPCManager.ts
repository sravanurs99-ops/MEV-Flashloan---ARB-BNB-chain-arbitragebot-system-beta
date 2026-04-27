import { ethers } from "ethers";
import { EventEmitter } from "events";
import { ChainId, ChainConfig } from "../types";
import logger from "./Logger";

const SRC = "RPCManager";

interface RPCEndpoint {
  url: string;
  provider: ethers.JsonRpcProvider;
  latencyMs: number;
  errorCount: number;
  lastCheck: number;
  healthy: boolean;
  isWs: boolean;
}

export class RPCManager extends EventEmitter {
  private readonly chainId: ChainId;
  private endpoints: RPCEndpoint[] = [];
  private wsEndpoints: RPCEndpoint[] = [];
  private activeIndex = 0;
  private activeWsIndex = 0;
  private healthCheckInterval?: ReturnType<typeof setInterval>;

  constructor(chainId: ChainId, config: ChainConfig) {
    super();
    this.chainId = chainId;

    for (const url of config.rpcUrls) {
      if (!url) continue;
      this.endpoints.push({
        url,
        provider: new ethers.JsonRpcProvider(url, chainId),
        latencyMs: 0,
        errorCount: 0,
        lastCheck: 0,
        healthy: true,
        isWs: false,
      });
    }

    for (const url of config.wsUrls) {
      if (!url) continue;
      try {
        const provider = new ethers.WebSocketProvider(url, chainId);
        const ws = provider.websocket as any;
        if (ws && typeof ws.on === 'function') {
          ws.on("error", (e: any) => {
            // just log it, don't crash
          });
        }
        
        this.wsEndpoints.push({
          url,
          provider: provider as unknown as ethers.JsonRpcProvider,
          latencyMs: 0,
          errorCount: 0,
          lastCheck: 0,
          healthy: true,
          isWs: true,
        });
      } catch (err) {
        logger.error(SRC, `Failed to initialize WebSocket provider for ${url}`);
      }
    }

    if (this.endpoints.length === 0 && this.wsEndpoints.length === 0) {
      throw new Error(
        `No RPC endpoints configured for chainId ${chainId}.\n` +
        `Check your .env file — set ETH_RPC_URL_1 / ARB_RPC_URL_1 / BSC_RPC_URL_1.`
      );
    }
  }

  /** Returns true if this manager has at least one usable endpoint */
  static hasEndpoints(config: { rpcUrls: string[]; wsUrls: string[] }): boolean {
    return (
      config.rpcUrls.some(Boolean) ||
      config.wsUrls.some(Boolean)
    );
  }

  /** Get the fastest healthy HTTP provider */
  getProvider(): ethers.JsonRpcProvider {
    const healthy = this.endpoints.filter(e => e.healthy);
    if (healthy.length === 0) {
      logger.warn(SRC, `All HTTP endpoints down for chain ${this.chainId}, using fallback`);
      return this.endpoints[0].provider;
    }
    // Sort by latency
    healthy.sort((a, b) => a.latencyMs - b.latencyMs);
    return healthy[0].provider;
  }

  /** Get WebSocket provider for streaming */
  getWsProvider(): ethers.WebSocketProvider | ethers.JsonRpcProvider {
    const healthy = this.wsEndpoints.filter(e => e.healthy);
    if (healthy.length > 0) {
      return healthy[0].provider as unknown as ethers.WebSocketProvider;
    }
    logger.warn(SRC, `No WS endpoint, falling back to HTTP for chain ${this.chainId}`);
    return this.getProvider();
  }

  /** Execute a call with automatic failover */
  async call<T>(fn: (provider: ethers.JsonRpcProvider) => Promise<T>): Promise<T> {
    const endpoints = this.endpoints.filter(e => e.healthy);
    const all = endpoints.length > 0 ? endpoints : this.endpoints;

    let lastError: Error | undefined;
    for (const ep of all) {
      try {
        const start = performance.now();
        const result = await fn(ep.provider);
        ep.latencyMs = performance.now() - start;
        ep.errorCount = Math.max(0, ep.errorCount - 1);
        return result;
      } catch (err) {
        lastError = err as Error;
        ep.errorCount++;
        if (ep.errorCount >= 3) {
          ep.healthy = false;
          logger.warn(SRC, `Endpoint marked unhealthy: ${ep.url}`, { errorCount: ep.errorCount });
        }
      }
    }
    throw lastError ?? new Error("All RPC endpoints failed");
  }

  startHealthChecks(intervalMs = 15_000): void {
    this.healthCheckInterval = setInterval(() => this._healthCheck(), intervalMs);
    this._healthCheck();
  }

  stopHealthChecks(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }
  }

  private async _healthCheck(): Promise<void> {
    const allEndpoints = [...this.endpoints, ...this.wsEndpoints];
    await Promise.allSettled(
      allEndpoints.map(async ep => {
        try {
          const start = performance.now();
          await ep.provider.getBlockNumber();
          ep.latencyMs = performance.now() - start;
          ep.healthy = true;
          ep.lastCheck = Date.now();
          ep.errorCount = 0;
        } catch {
          ep.errorCount++;
          ep.healthy = ep.errorCount < 3;
          ep.lastCheck = Date.now();
        }
      })
    );

    const latencies = Object.fromEntries(
      allEndpoints.map(e => [e.url.slice(0, 40), e.latencyMs])
    );
    this.emit("health", latencies);
  }

  getLatencies(): Record<string, number> {
    return Object.fromEntries(
      [...this.endpoints, ...this.wsEndpoints]
        .map(e => [e.url.slice(0, 40) + "...", e.latencyMs])
    );
  }

  async destroy(): Promise<void> {
    this.stopHealthChecks();
    for (const ep of [...this.endpoints, ...this.wsEndpoints]) {
      if (ep.isWs) {
        try { await (ep.provider as unknown as ethers.WebSocketProvider).destroy(); } catch {}
      }
    }
  }
}
