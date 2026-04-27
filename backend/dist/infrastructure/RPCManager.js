"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RPCManager = void 0;
const ethers_1 = require("ethers");
const events_1 = require("events");
const Logger_1 = __importDefault(require("./Logger"));
const SRC = "RPCManager";
class RPCManager extends events_1.EventEmitter {
    chainId;
    endpoints = [];
    wsEndpoints = [];
    activeIndex = 0;
    activeWsIndex = 0;
    healthCheckInterval;
    constructor(chainId, config) {
        super();
        this.chainId = chainId;
        for (const url of config.rpcUrls) {
            if (!url)
                continue;
            this.endpoints.push({
                url,
                provider: new ethers_1.ethers.JsonRpcProvider(url, chainId),
                latencyMs: 0,
                errorCount: 0,
                lastCheck: 0,
                healthy: true,
                isWs: false,
            });
        }
        for (const url of config.wsUrls) {
            if (!url)
                continue;
            try {
                const provider = new ethers_1.ethers.WebSocketProvider(url, chainId);
                const ws = provider.websocket;
                if (ws && typeof ws.on === 'function') {
                    ws.on("error", (e) => {
                        // just log it, don't crash
                    });
                }
                this.wsEndpoints.push({
                    url,
                    provider: provider,
                    latencyMs: 0,
                    errorCount: 0,
                    lastCheck: 0,
                    healthy: true,
                    isWs: true,
                });
            }
            catch (err) {
                Logger_1.default.error(SRC, `Failed to initialize WebSocket provider for ${url}`);
            }
        }
        if (this.endpoints.length === 0 && this.wsEndpoints.length === 0) {
            throw new Error(`No RPC endpoints configured for chainId ${chainId}.\n` +
                `Check your .env file — set ETH_RPC_URL_1 / ARB_RPC_URL_1 / BSC_RPC_URL_1.`);
        }
    }
    /** Returns true if this manager has at least one usable endpoint */
    static hasEndpoints(config) {
        return (config.rpcUrls.some(Boolean) ||
            config.wsUrls.some(Boolean));
    }
    /** Get the fastest healthy HTTP provider */
    getProvider() {
        const healthy = this.endpoints.filter(e => e.healthy);
        if (healthy.length === 0) {
            Logger_1.default.warn(SRC, `All HTTP endpoints down for chain ${this.chainId}, using fallback`);
            return this.endpoints[0].provider;
        }
        // Sort by latency
        healthy.sort((a, b) => a.latencyMs - b.latencyMs);
        return healthy[0].provider;
    }
    /** Get WebSocket provider for streaming */
    getWsProvider() {
        const healthy = this.wsEndpoints.filter(e => e.healthy);
        if (healthy.length > 0) {
            return healthy[0].provider;
        }
        Logger_1.default.warn(SRC, `No WS endpoint, falling back to HTTP for chain ${this.chainId}`);
        return this.getProvider();
    }
    /** Execute a call with automatic failover */
    async call(fn) {
        const endpoints = this.endpoints.filter(e => e.healthy);
        const all = endpoints.length > 0 ? endpoints : this.endpoints;
        let lastError;
        for (const ep of all) {
            try {
                const start = performance.now();
                const result = await fn(ep.provider);
                ep.latencyMs = performance.now() - start;
                ep.errorCount = Math.max(0, ep.errorCount - 1);
                return result;
            }
            catch (err) {
                lastError = err;
                ep.errorCount++;
                if (ep.errorCount >= 3) {
                    ep.healthy = false;
                    Logger_1.default.warn(SRC, `Endpoint marked unhealthy: ${ep.url}`, { errorCount: ep.errorCount });
                }
            }
        }
        throw lastError ?? new Error("All RPC endpoints failed");
    }
    startHealthChecks(intervalMs = 15_000) {
        this.healthCheckInterval = setInterval(() => this._healthCheck(), intervalMs);
        this._healthCheck();
    }
    stopHealthChecks() {
        if (this.healthCheckInterval) {
            clearInterval(this.healthCheckInterval);
        }
    }
    async _healthCheck() {
        const allEndpoints = [...this.endpoints, ...this.wsEndpoints];
        await Promise.allSettled(allEndpoints.map(async (ep) => {
            try {
                const start = performance.now();
                await ep.provider.getBlockNumber();
                ep.latencyMs = performance.now() - start;
                ep.healthy = true;
                ep.lastCheck = Date.now();
                ep.errorCount = 0;
            }
            catch {
                ep.errorCount++;
                ep.healthy = ep.errorCount < 3;
                ep.lastCheck = Date.now();
            }
        }));
        const latencies = Object.fromEntries(allEndpoints.map(e => [e.url.slice(0, 40), e.latencyMs]));
        this.emit("health", latencies);
    }
    getLatencies() {
        return Object.fromEntries([...this.endpoints, ...this.wsEndpoints]
            .map(e => [e.url.slice(0, 40) + "...", e.latencyMs]));
    }
    async destroy() {
        this.stopHealthChecks();
        for (const ep of [...this.endpoints, ...this.wsEndpoints]) {
            if (ep.isWs) {
                try {
                    await ep.provider.destroy();
                }
                catch { }
            }
        }
    }
}
exports.RPCManager = RPCManager;
//# sourceMappingURL=RPCManager.js.map