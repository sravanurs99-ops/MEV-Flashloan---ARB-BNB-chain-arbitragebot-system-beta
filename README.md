# MEV Arbitrage Bot

> ⚠️ **MY TEST BOT — VIBE CODED ENTIRELY USING CLAUDE AND GEMINI FREE TIER ONES**
>
> **DO NOT USE THIS. IT MAY RESULT IN LOSSES. NO GUARANTEES WHATSOEVER.**

---

## What is this?

A BSC/ETH MEV flash-loan arbitrage bot I built as a personal experiment using AI coding assistants (Claude + Gemini free tiers). It scans DEX pools for price inefficiencies and attempts atomic flash-loan arbitrage via a custom smart contract.

This is a **learning project**. It is not production-ready, not audited, and not profitable in its current state.

---

## Stack

- **Backend** — Node.js + TypeScript, ethers.js, WebSocket server
- **Frontend** — Next.js dashboard with real-time scanner feed
- **Smart Contract** — Solidity (Flash Loan + multi-hop DEX swaps)
- **DEXes** — PancakeSwap V2/V3, Uniswap V3
- **Flash Loans** — Aave V3, PancakeSwap

---

## Features

- Real-time pool scanning with per-step pipeline visibility (TICK → SPREAD → SIM → DECISION)
- DecisionEngine with weighted scoring (profit, liquidity, slippage, gas, momentum)
- Flashbots bundle support
- Live dashboard: PnL chart, trade log, system health, scanner feed
- Smart contract deployable from UI

---

## Disclaimer

```
THIS SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
USE AT YOUR OWN RISK. THE AUTHOR ACCEPTS NO RESPONSIBILITY FOR
ANY FINANCIAL LOSSES INCURRED FROM USING THIS CODE.

This bot was built for educational purposes only.
It has NOT been audited. It has NOT been tested with real funds.
Crypto trading carries extreme risk of total loss.
```

---

## Setup (if you still want to look around)

1. Copy `.env.example` → `.env` and fill in your values
2. `cd backend && npm install && npm run build`
3. `cd frontend && npm install && npm run dev`
4. Backend: `npm start` from `/backend`

**Never run with `AUTO_TRADE_ENABLED=true` unless you understand exactly what you're doing.**

---

## License

MIT — do whatever you want with it, just don't blame me.
