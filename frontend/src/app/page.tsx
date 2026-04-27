"use client";
import { useState, useEffect, useCallback } from "react";
import { useWebSocket } from "../hooks/useWebSocket";
import { Header } from "../components/Header";
import { ControlPanel } from "../components/ControlPanel";
import { PnLChart } from "../components/PnLChart";
import { TradeLog } from "../components/TradeLog";
import { SystemHealthPanel } from "../components/SystemHealth";
import { LiveLogs } from "../components/LiveLogs";
import { SettingsPanel } from "../components/SettingsPanel";
import { ContractPanel } from "../components/ContractPanel";
import { WalletStatusPanel } from "../components/WalletStatusPanel";
import { ScannerPanel } from "../components/ScannerPanel";
import {
  api,
  BotStatus, BotConfig, PnLSnapshot, PnLDataPoint,
  ArbitrageOpportunity, TradeRecord, SystemHealth, LogEntry,
} from "../lib/api";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4001";

export default function DashboardPage() {
  const [botStatus, setBotStatus]         = useState<BotStatus | null>(null);
  const [config, setConfig]               = useState<BotConfig | null>(null);
  const [pnl, setPnL]                     = useState<PnLSnapshot | null>(null);
  const [pnlChart, setPnLChart]           = useState<PnLDataPoint[]>([]);
  const [opportunities, setOpportunities] = useState<ArbitrageOpportunity[]>([]);
  const [trades, setTrades]               = useState<TradeRecord[]>([]);
  const [tradeTotal, setTradeTotal]       = useState(0);
  const [health, setHealth]               = useState<SystemHealth | null>(null);
  const [logs, setLogs]                   = useState<LogEntry[]>([]);
  const [activeTab, setActiveTab]         = useState<"dashboard" | "settings" | "contract">("dashboard");

  const loadAll = useCallback(async () => {
    const [s, c, p, chart, opps, t, h, l] = await Promise.allSettled([
      api.getBotStatus(), api.getConfig(), api.getPnL(),
      api.getPnLChart("24h"), api.getOpportunities(),
      api.getTrades(), api.getSystemHealth(), api.getLogs(),
    ]);
    if (s.status === "fulfilled") setBotStatus(s.value);
    if (c.status === "fulfilled") setConfig(c.value);
    if (p.status === "fulfilled") setPnL(p.value);
    if (chart.status === "fulfilled") setPnLChart(chart.value);
    if (opps.status === "fulfilled") setOpportunities(opps.value);
    if (t.status === "fulfilled") { setTrades(t.value.trades); setTradeTotal(t.value.total); }
    if (h.status === "fulfilled") setHealth(h.value);
    if (l.status === "fulfilled") setLogs(l.value);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  // Poll bot status every 30s to pick up wallet balance refreshes and contract address changes
  useEffect(() => {
    const t = setInterval(() => {
      api.getBotStatus().then(setBotStatus).catch(() => {});
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  const { status: wsStatus } = useWebSocket(WS_URL, {
    onMessage: (msg) => {
      switch (msg.type) {
        case "OPPORTUNITY_DETECTED":
          setOpportunities(prev => {
            const opp = msg.payload as ArbitrageOpportunity;
            return [opp, ...prev.filter(o => o.id !== opp.id).slice(0, 49)];
          });
          break;
        case "TRADE_EXECUTED":
          setTrades(prev => {
            const t = msg.payload as TradeRecord;
            const idx = prev.findIndex(r => r.id === t.id);
            if (idx >= 0) { const u = [...prev]; u[idx] = t; return u; }
            setTradeTotal(n => n + 1);
            return [t, ...prev.slice(0, 99)];
          });
          break;
        case "PNL_UPDATE":   setPnL(msg.payload as PnLSnapshot); break;
        case "SYSTEM_HEALTH": setHealth(msg.payload as SystemHealth); break;
        case "BOT_STATUS":
          setBotStatus(prev => ({ ...(prev ?? {
            running: false, startedAt: 0, uptime: 0, activeTrades: 0,
            flashbotsChains: [], dynamicMinProfitUsd: 0, effectiveGasPriceGwei: 0
          }), ...(msg.payload as Partial<BotStatus>) }) as BotStatus);
          break;
        case "LOG_ENTRY": setLogs(prev => [...prev.slice(-499), msg.payload as LogEntry]); break;
      }
    },
    reconnectDelay: 2000,
  });

  const handleExecuteTrade = async (id: string) => {
    const record = await api.executeTrade(id);
    setTrades(prev => [record, ...prev.slice(0, 99)]);
    setTradeTotal(n => n + 1);
  };
  const handlePeriodChange = async (period: string) => setPnLChart(await api.getPnLChart(period));
  const handleLoadMoreTrades = async () => {
    const { trades: more, total } = await api.getTrades(trades.length, 50);
    setTrades(prev => [...prev, ...more]);
    setTradeTotal(total);
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Header wsStatus={wsStatus} botStatus={botStatus} />

      {/* Tab bar */}
      <div style={{ background: "var(--surface)", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", padding: "0 12px" }}>
        {(["dashboard", "settings", "contract"] as const).map(tab => (
          <button key={tab} className={`bb-tab ${activeTab === tab ? "active" : ""}`} onClick={() => setActiveTab(tab)}>
            {tab === "dashboard" ? "DASHBOARD" : tab === "settings" ? "SETTINGS & KEYS" : "SMART CONTRACT"}
          </button>
        ))}
        <div style={{ marginLeft: "auto", fontSize: 9, color: "var(--muted)", paddingRight: 4 }}>
          MEV ARBITRAGE TERMINAL v2.0
        </div>
      </div>

      {activeTab === "dashboard" && (
        <div style={{ padding: "8px", display: "flex", flexDirection: "column", gap: 0 }}>

          {/* ── Row 1: Wallet + Contracts strip (full width, compact) */}
          <WalletStatusPanel botStatus={botStatus} />

          {/* ── Row 2: Command | PnL Chart | System Health */}
          <div style={{ display: "grid", gridTemplateColumns: "220px 1fr 220px", gap: 0, borderTop: "1px solid var(--border)", marginTop: 8 }}>
            <ControlPanel status={botStatus} config={config} onUpdate={loadAll} />
            <div style={{ borderLeft: "1px solid var(--border)", borderRight: "1px solid var(--border)" }}>
              <PnLChart pnl={pnl} chart={pnlChart} onPeriodChange={handlePeriodChange} />
            </div>
            <SystemHealthPanel health={health} />
          </div>

          {/* ── Row 3: Scanner — decision feed + strategy stats + opportunities */}
          <div style={{ marginTop: 8 }}>
            <ScannerPanel
              opportunities={opportunities}
              logs={logs}
              health={health}
              onExecute={handleExecuteTrade}
            />
          </div>

          {/* ── Row 4: Trade Log | Live Logs */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0, marginTop: 8 }}>
            <div style={{ borderRight: "1px solid var(--border)" }}>
              <TradeLog trades={trades} total={tradeTotal} onLoadMore={handleLoadMoreTrades} />
            </div>
            <LiveLogs logs={logs} />
          </div>
        </div>
      )}

      {activeTab === "settings" && (
        <div style={{ padding: 12 }}>
          <SettingsPanel />
        </div>
      )}
      {activeTab === "contract" && (
        <div style={{ padding: 12 }}>
          <ContractPanel onDeploySuccess={loadAll} />
        </div>
      )}
    </div>
  );
}
