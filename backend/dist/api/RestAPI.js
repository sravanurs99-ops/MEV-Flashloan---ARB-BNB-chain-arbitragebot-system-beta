"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRestAPI = createRestAPI;
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ethers_1 = require("ethers");
// @ts-ignore
const solc_1 = __importDefault(require("solc"));
const Logger_1 = __importDefault(require("../infrastructure/Logger"));
const config_1 = require("../config/config");
const SRC = "RestAPI";
function createRestAPI(bot) {
    const app = (0, express_1.default)();
    app.set("json replacer", (_key, value) => typeof value === "bigint" ? value.toString() : value);
    app.use((0, helmet_1.default)());
    app.use((0, cors_1.default)({ origin: process.env.FRONTEND_URL || "*" }));
    app.use(express_1.default.json());
    // ── Health ────────────────────────────────────────────────────────────────
    app.get("/health", (_req, res) => {
        res.json({ status: "ok", uptime: process.uptime(), ts: Date.now() });
    });
    // ── Bot control ───────────────────────────────────────────────────────────
    app.post("/api/bot/start", async (_req, res) => {
        await bot.start();
        res.json({ status: "started" });
    });
    app.post("/api/bot/stop", (_req, res) => {
        bot.stop();
        res.json({ status: "stopped" });
    });
    app.get("/api/bot/status", (_req, res) => {
        res.json(bot.getStatus());
    });
    // ── Config ────────────────────────────────────────────────────────────────
    app.get("/api/config", (_req, res) => {
        const cfg = bot.getConfig();
        res.json({ ...cfg });
    });
    app.get("/api/env", (_req, res) => {
        try {
            const envPath = path_1.default.resolve(__dirname, "../../../.env");
            if (!fs_1.default.existsSync(envPath))
                return res.json({});
            const envStr = fs_1.default.readFileSync(envPath, "utf8");
            const lines = envStr.split("\n");
            const envData = {};
            lines.forEach(line => {
                if (!line.trim() || line.startsWith("#"))
                    return;
                const [key, ...rest] = line.split("=");
                envData[key.trim()] = rest.join("=").trim();
            });
            res.json(envData);
        }
        catch (err) {
            res.status(500).json({ error: "Failed to read .env" });
        }
    });
    app.post("/api/env", (req, res) => {
        try {
            const updates = req.body;
            const envPath = path_1.default.resolve(__dirname, "../../../.env");
            let envStr = fs_1.default.existsSync(envPath) ? fs_1.default.readFileSync(envPath, "utf8") : "";
            for (const [key, value] of Object.entries(updates)) {
                const regex = new RegExp(`^${key}=.*`, "m");
                if (regex.test(envStr)) {
                    envStr = envStr.replace(regex, `${key}=${value}`);
                }
                else {
                    envStr += `\n${key}=${value}`;
                }
                process.env[key] = value; // update in memory
            }
            fs_1.default.writeFileSync(envPath, envStr.trim() + "\n");
            res.json({ status: "updated" });
        }
        catch (err) {
            res.status(500).json({ error: "Failed to update .env" });
        }
    });
    app.patch("/api/config", (req, res) => {
        const updates = req.body;
        // Sanitise: block dangerous fields
        delete updates.whitelistedTokens; // must use dedicated endpoint
        bot.updateConfig(updates);
        res.json({ status: "updated", config: bot.getConfig() });
    });
    // ── Smart Contract ────────────────────────────────────────────────────────
    app.get("/api/contract/code", (_req, res) => {
        const contractPath = path_1.default.resolve(__dirname, "../../../contracts/FlashArbitrage.sol");
        if (fs_1.default.existsSync(contractPath)) {
            res.json({ code: fs_1.default.readFileSync(contractPath, "utf8") });
        }
        else {
            res.status(404).json({ error: "Contract file not found" });
        }
    });
    app.post("/api/contract/deploy", async (req, res) => {
        try {
            const { chainId } = req.body;
            const chainCfg = config_1.CHAIN_CONFIGS[chainId];
            if (!chainCfg)
                return res.status(400).json({ error: "Invalid chainId" });
            const rpcUrl = chainCfg.rpcUrls[0];
            const aavePoolProvider = chainCfg.aavePoolProvider;
            // Re-read private key from process.env to get the latest
            const privateKey = process.env.WALLET_PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
            if (!privateKey || privateKey.includes("...")) {
                return res.status(400).json({ error: "Invalid WALLET_PRIVATE_KEY or DEPLOYER_PRIVATE_KEY in .env" });
            }
            if (!rpcUrl) {
                return res.status(400).json({ error: "No RPC URL configured for this chain" });
            }
            Logger_1.default.info(SRC, "Compiling contract via solc...");
            const contractPath = path_1.default.resolve(__dirname, "../../../contracts/FlashArbitrage.sol");
            const source = fs_1.default.readFileSync(contractPath, "utf8");
            const input = {
                language: 'Solidity',
                sources: { 'FlashArbitrage.sol': { content: source } },
                settings: {
                    outputSelection: { '*': { '*': ['abi', 'evm.bytecode'] } }
                }
            };
            const output = JSON.parse(solc_1.default.compile(JSON.stringify(input)));
            if (output.errors) {
                const errors = output.errors.filter((e) => e.severity === 'error');
                if (errors.length > 0) {
                    throw new Error(errors[0].formattedMessage);
                }
            }
            const contractOutput = output.contracts['FlashArbitrage.sol']['FlashArbitrage'];
            const abi = contractOutput.abi;
            const bytecode = contractOutput.evm.bytecode.object;
            const provider = new ethers_1.ethers.JsonRpcProvider(rpcUrl);
            const wallet = new ethers_1.ethers.Wallet(privateKey, provider);
            const factory = new ethers_1.ethers.ContractFactory(abi, bytecode, wallet);
            Logger_1.default.info(SRC, `Deploying contract to ${chainCfg.name}...`);
            const contract = await factory.deploy(aavePoolProvider);
            await contract.waitForDeployment();
            const address = await contract.getAddress();
            Logger_1.default.info(SRC, `Contract deployed at ${address}`);
            // Update .env with new address
            const envPath = path_1.default.resolve(__dirname, "../../../.env");
            let envStr = fs_1.default.readFileSync(envPath, "utf8");
            const keyMap = { 1: "CONTRACT_ADDRESS_ETH", 42161: "CONTRACT_ADDRESS_ARB", 56: "CONTRACT_ADDRESS_BSC" };
            const envKey = keyMap[chainId];
            if (envKey) {
                if (envStr.includes(`${envKey}=`)) {
                    envStr = envStr.replace(new RegExp(`^${envKey}=.*`, "m"), `${envKey}=${address}`);
                }
                else {
                    envStr += `\n${envKey}=${address}`;
                }
                fs_1.default.writeFileSync(envPath, envStr.trim() + "\n");
                process.env[envKey] = address;
            }
            res.json({ address, status: "deployed" });
        }
        catch (err) {
            Logger_1.default.error(SRC, "Contract deployment failed", err);
            res.status(500).json({ error: err.message });
        }
    });
    app.post("/api/trade/execute", async (req, res) => {
        const { opportunityId } = req.body;
        if (!opportunityId)
            return res.status(400).json({ error: "opportunityId required" });
        try {
            const record = await bot.executeManualTrade(opportunityId);
            res.json(record);
        }
        catch (err) {
            res.status(500).json({ error: err.message });
        }
    });
    // ── Opportunities ─────────────────────────────────────────────────────────
    app.get("/api/opportunities", (_req, res) => {
        res.json(bot.getActiveOpportunities());
    });
    // ── Trade logs ────────────────────────────────────────────────────────────
    app.get("/api/trades", (req, res) => {
        const limit = parseInt(req.query.limit ?? "100");
        const offset = parseInt(req.query.offset ?? "0");
        const trades = bot.getTradeHistory(offset, limit);
        res.json({ trades, total: bot.getTradeCount() });
    });
    app.get("/api/trades/:id", (req, res) => {
        const trade = bot.getTradeById(req.params.id);
        if (!trade)
            return res.status(404).json({ error: "Not found" });
        res.json(trade);
    });
    // ── PnL ───────────────────────────────────────────────────────────────────
    app.get("/api/pnl", (_req, res) => {
        res.json(bot.getPnL());
    });
    app.get("/api/pnl/chart", (req, res) => {
        const period = req.query.period ?? "24h";
        res.json(bot.getPnLChart(period));
    });
    // ── System health ─────────────────────────────────────────────────────────
    app.get("/api/health/system", (_req, res) => {
        res.json(bot.getSystemHealth());
    });
    // ── Logs ──────────────────────────────────────────────────────────────────
    app.get("/api/logs", (req, res) => {
        const limit = parseInt(req.query.limit ?? "200");
        res.json(Logger_1.default.getHistory(limit));
    });
    // ── Token whitelist ───────────────────────────────────────────────────────
    app.post("/api/tokens/approve", (req, res) => {
        const { address } = req.body;
        bot.approveToken(address);
        res.json({ status: "approved", address });
    });
    app.post("/api/tokens/blacklist", (req, res) => {
        const { address } = req.body;
        bot.blacklistToken(address);
        res.json({ status: "blacklisted", address });
    });
    // ── Error handler ─────────────────────────────────────────────────────────
    app.use((err, _req, res, _next) => {
        Logger_1.default.error(SRC, "Unhandled API error", err);
        res.status(500).json({ error: "Internal server error" });
    });
    return app;
}
//# sourceMappingURL=RestAPI.js.map