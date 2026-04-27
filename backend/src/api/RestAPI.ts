import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import fs from "fs";
import path from "path";
import { ethers } from "ethers";
// @ts-ignore
import solc from "solc";
import { ArbitrageBot } from "../bot/ArbitrageBot";
import { BotConfig, ChainId } from "../types";
import logger from "../infrastructure/Logger";
import { APP_CONFIG, CHAIN_CONFIGS } from "../config/config";

const SRC = "RestAPI";

export function createRestAPI(bot: ArbitrageBot): express.Application {
  const app = express();

  app.set("json replacer", (_key: string, value: unknown) => 
    typeof value === "bigint" ? value.toString() : value
  );

  app.use(helmet());
  app.use(cors({ origin: process.env.FRONTEND_URL || "*" }));
  app.use(express.json());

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
      const envPath = path.resolve(__dirname, "../../../.env");
      if (!fs.existsSync(envPath)) return res.json({});
      const envStr = fs.readFileSync(envPath, "utf8");
      const lines = envStr.split("\n");
      const envData: Record<string, string> = {};
      lines.forEach(line => {
        if (!line.trim() || line.startsWith("#")) return;
        const [key, ...rest] = line.split("=");
        envData[key.trim()] = rest.join("=").trim();
      });
      res.json(envData);
    } catch (err) {
      res.status(500).json({ error: "Failed to read .env" });
    }
  });

  app.post("/api/env", (req, res) => {
    try {
      const updates = req.body;
      const envPath = path.resolve(__dirname, "../../../.env");
      let envStr = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
      
      for (const [key, value] of Object.entries(updates)) {
        const regex = new RegExp(`^${key}=.*`, "m");
        if (regex.test(envStr)) {
          envStr = envStr.replace(regex, `${key}=${value}`);
        } else {
          envStr += `\n${key}=${value}`;
        }
        process.env[key] = value as string; // update in memory
      }
      fs.writeFileSync(envPath, envStr.trim() + "\n");
      
      res.json({ status: "updated" });
    } catch (err) {
      res.status(500).json({ error: "Failed to update .env" });
    }
  });

  app.patch("/api/config", (req, res) => {
    const updates = req.body as Partial<BotConfig>;
    // Sanitise: block dangerous fields
    delete (updates as Record<string, unknown>).whitelistedTokens; // must use dedicated endpoint
    bot.updateConfig(updates);
    res.json({ status: "updated", config: bot.getConfig() });
  });

  // ── Smart Contract ────────────────────────────────────────────────────────
  app.get("/api/contract/code", (_req, res) => {
    const contractPath = path.resolve(__dirname, "../../../contracts/FlashArbitrage.sol");
    if (fs.existsSync(contractPath)) {
      res.json({ code: fs.readFileSync(contractPath, "utf8") });
    } else {
      res.status(404).json({ error: "Contract file not found" });
    }
  });

  app.post("/api/contract/deploy", async (req, res) => {
    try {
      const { chainId } = req.body;
      const chainCfg = CHAIN_CONFIGS[chainId as keyof typeof CHAIN_CONFIGS];
      if (!chainCfg) return res.status(400).json({ error: "Invalid chainId" });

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

      logger.info(SRC, "Compiling contract via solc...");
      const contractPath = path.resolve(__dirname, "../../../contracts/FlashArbitrage.sol");
      const source = fs.readFileSync(contractPath, "utf8");
      
      const input = {
        language: 'Solidity',
        sources: { 'FlashArbitrage.sol': { content: source } },
        settings: {
          outputSelection: { '*': { '*': ['abi', 'evm.bytecode'] } }
        }
      };
      
      const output = JSON.parse(solc.compile(JSON.stringify(input)));
      if (output.errors) {
        const errors = output.errors.filter((e: any) => e.severity === 'error');
        if (errors.length > 0) {
          throw new Error(errors[0].formattedMessage);
        }
      }
      
      const contractOutput = output.contracts['FlashArbitrage.sol']['FlashArbitrage'];
      const abi = contractOutput.abi;
      const bytecode = contractOutput.evm.bytecode.object;
      
      const provider = new ethers.JsonRpcProvider(rpcUrl);
      const wallet = new ethers.Wallet(privateKey, provider);
      const factory = new ethers.ContractFactory(abi, bytecode, wallet);
      
      logger.info(SRC, `Deploying contract to ${chainCfg.name}...`);
      const contract = await factory.deploy(aavePoolProvider);
      await contract.waitForDeployment();
      
      const address = await contract.getAddress();
      logger.info(SRC, `Contract deployed at ${address}`);
      
      // Update .env with new address
      const envPath = path.resolve(__dirname, "../../../.env");
      let envStr = fs.readFileSync(envPath, "utf8");
      const keyMap: Record<number, string> = { 1: "CONTRACT_ADDRESS_ETH", 42161: "CONTRACT_ADDRESS_ARB", 56: "CONTRACT_ADDRESS_BSC" };
      const envKey = keyMap[chainId as number];
      if (envKey) {
        if (envStr.includes(`${envKey}=`)) {
          envStr = envStr.replace(new RegExp(`^${envKey}=.*`, "m"), `${envKey}=${address}`);
        } else {
          envStr += `\n${envKey}=${address}`;
        }
        fs.writeFileSync(envPath, envStr.trim() + "\n");
        process.env[envKey] = address;
      }

      // Update bot's in-memory state so getStatus() and executor reflect the new address immediately
      bot.updateContractAddress(chainId as ChainId, address);

      res.json({ address, status: "deployed" });
    } catch (err) {
      logger.error(SRC, "Contract deployment failed", err);
      res.status(500).json({ error: (err as Error).message });
    }
  });
  app.post("/api/trade/execute", async (req, res) => {
    const { opportunityId } = req.body as { opportunityId: string };
    if (!opportunityId) return res.status(400).json({ error: "opportunityId required" });
    try {
      const record = await bot.executeManualTrade(opportunityId);
      res.json(record);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── Opportunities ─────────────────────────────────────────────────────────
  app.get("/api/opportunities", (_req, res) => {
    res.json(bot.getActiveOpportunities());
  });

  // ── Trade logs ────────────────────────────────────────────────────────────
  app.get("/api/trades", (req, res) => {
    const limit = parseInt(req.query.limit as string ?? "100");
    const offset = parseInt(req.query.offset as string ?? "0");
    const trades = bot.getTradeHistory(offset, limit);
    res.json({ trades, total: bot.getTradeCount() });
  });

  app.get("/api/trades/:id", (req, res) => {
    const trade = bot.getTradeById(req.params.id);
    if (!trade) return res.status(404).json({ error: "Not found" });
    res.json(trade);
  });

  // ── PnL ───────────────────────────────────────────────────────────────────
  app.get("/api/pnl", (_req, res) => {
    res.json(bot.getPnL());
  });

  app.get("/api/pnl/chart", (req, res) => {
    const period = (req.query.period as string) ?? "24h";
    res.json(bot.getPnLChart(period));
  });

  // ── System health ─────────────────────────────────────────────────────────
  app.get("/api/health/system", (_req, res) => {
    res.json(bot.getSystemHealth());
  });

  // ── Logs ──────────────────────────────────────────────────────────────────
  app.get("/api/logs", (req, res) => {
    const limit = parseInt(req.query.limit as string ?? "200");
    res.json(logger.getHistory(limit));
  });

  // ── Token whitelist ───────────────────────────────────────────────────────
  app.post("/api/tokens/approve", (req, res) => {
    const { address } = req.body as { address: string };
    bot.approveToken(address);
    res.json({ status: "approved", address });
  });

  app.post("/api/tokens/blacklist", (req, res) => {
    const { address } = req.body as { address: string };
    bot.blacklistToken(address);
    res.json({ status: "blacklisted", address });
  });

  // ── Error handler ─────────────────────────────────────────────────────────
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error(SRC, "Unhandled API error", err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
