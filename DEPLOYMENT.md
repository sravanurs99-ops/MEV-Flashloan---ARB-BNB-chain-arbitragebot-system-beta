# MEV Arbitrage System — Deployment Guide

## Prerequisites

- Node.js 20+
- npm 9+
- Docker + Docker Compose (optional)
- Alchemy or Infura account (WebSocket support required)
- Funded Ethereum wallet (≥0.1 ETH for gas + capital)
- A separate Flashbots signing keypair

---

## 1. Clone & Install

```bash
# Navigate into the project
cd mev-arb-system

# Install backend
cd backend && npm install && cd ..

# Install frontend
cd frontend && npm install && cd ..

# Install contract tooling
cd contracts && npm install && cd ..
```

---

## 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your keys and RPC URLs
```

Critical fields:
- `WALLET_PRIVATE_KEY` — your trading wallet
- `FLASHBOTS_SIGNING_KEY` — SEPARATE key used only to sign Flashbots requests
- `ETH_RPC_URL_1` / `ETH_WS_URL_1` — primary Alchemy endpoints
- `CONTRACT_ADDRESS_ETH` — filled AFTER step 4

---

## 3. Compile Contracts

```bash
cd contracts
npx hardhat compile
```

---

## 4. Deploy Contracts

```bash
# Deploy to Ethereum mainnet
DEPLOY_CHAIN=1 npx ts-node ../scripts/deploy.ts

# Deploy to Arbitrum
DEPLOY_CHAIN=42161 npx ts-node ../scripts/deploy.ts

# Deploy to BSC
DEPLOY_CHAIN=56 npx ts-node ../scripts/deploy.ts
```

After each deployment, copy the contract address into your `.env`:
```
CONTRACT_ADDRESS_ETH=0x...
```

---

## 5. Run Locally

### Development (with hot-reload)

```bash
# Terminal 1 — Backend
cd backend
npm run dev

# Terminal 2 — Frontend
cd frontend
npm run dev
```

Open `http://localhost:3000`

### Production build

```bash
# Build backend
cd backend && npm run build

# Start backend
npm start

# Build & start frontend
cd frontend && npm run build && npm start
```

---

## 6. Docker Deployment

```bash
# Build and start all services
docker-compose up --build -d

# View logs
docker-compose logs -f backend

# Stop
docker-compose down
```

---

## 7. First Run Checklist

1. Open dashboard at `http://localhost:3000`
2. Verify WebSocket shows "CONNECTED" (top right)
3. Check System Health panel — all RPC endpoints green
4. Set **AUTO TRADE = OFF** initially
5. Watch Arbitrage Monitor for opportunities
6. Manually execute 1-2 trades using the ⚡ button
7. Review Trade Log — confirm bundles are submitted
8. When confident, enable AUTO TRADE

---

## 8. Security Hardening (Production)

```bash
# Encrypt private keys at rest using OS keyring or Vault
# Never store plaintext keys in .env on shared servers

# Use a dedicated VPS (low latency to Ethereum nodes)
# Run near Alchemy / Infura data centers (AWS us-east-1)

# Firewall: expose only ports 3000 and 4000 (no direct 4001)
# Put Nginx in front with TLS

# Set RISK_LIMIT_USD to cap max daily loss
# Keep SIMULATION_ENABLED=true until thoroughly tested
```

---

## 9. Configuration Reference

| Env Var               | Default | Description                               |
|-----------------------|---------|-------------------------------------------|
| MIN_PROFIT_USD        | 5       | Skip opportunities below this USD profit  |
| MIN_CONFIDENCE        | 0.72    | Min decision engine confidence (0-1)      |
| MAX_SLIPPAGE_BPS      | 50      | Max slippage tolerance (0.5%)             |
| MAX_GAS_PRICE_GWEI    | 200     | Skip execution if gas above this          |
| MAX_CONCURRENT_TRADES | 3       | Max simultaneous flash loan executions    |
| RISK_LIMIT_USD        | 10000   | Stop bot if daily loss exceeds this       |
| AUTO_TRADE_ENABLED    | false   | Must be set true to auto-execute          |
| SIMULATION_ENABLED    | true    | Simulate every opportunity before bundle  |

---

## 10. Adding Strategy Plugins

```typescript
// backend/src/strategy/plugins/MyPlugin.ts
import { StrategyPlugin } from "./index";

export const MyPlugin: StrategyPlugin = {
  name: "MyPlugin",
  version: "1.0.0",
  evaluate(opp, score, ethPrice) {
    // Custom logic here
    // Return modified score or original
    return score;
  },
};

// Register in ArbitrageBot constructor:
pluginRegistry.register(MyPlugin);
```

---

## 11. Multi-Chain Support

Enable additional chains in `.env`:
```
ACTIVE_CHAINS=1,42161,56
```

Each chain needs its own:
- RPC + WS URLs
- Deployed contract address
- Router/factory addresses (already configured for major DEXes)

---

## 12. Monitoring & Alerts

The system exposes:
- `GET /health` — basic health check
- `GET /api/health/system` — full system health JSON
- WebSocket `SYSTEM_HEALTH` events every 5 minutes

Integrate with Datadog/Grafana by forwarding the health endpoint.

---

## Known Limitations

- V3 swap simulation uses first-order approximation (single-tick).
  For large trades crossing multiple ticks, actual output may differ.
  Mitigated by the `minAmountOut` slippage guard in the contract.

- Triangular arbitrage detection is path-length limited to 3 hops
  to bound computational complexity.

- Flashbots relay is Ethereum mainnet only.
  On Arbitrum and BSC, transactions use the public mempool
  (with competitive gas pricing to stay ahead of searchers).

---

*⚠️ MEV trading involves significant financial risk. Test thoroughly
on forked mainnet (Hardhat/Anvil) before deploying with real capital.*
