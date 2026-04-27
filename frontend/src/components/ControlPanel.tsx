"use client";
import { useState } from "react";
import { api, BotStatus, BotConfig } from "../lib/api";

interface Props { status: BotStatus | null; config: BotConfig | null; onUpdate: () => void; }

export function ControlPanel({ status, config, onUpdate }: Props) {
  const [loading, setLoading] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [edits, setEdits] = useState<Partial<BotConfig>>({});

  const running = status?.running ?? false;

  const handleStart = async () => { setLoading(true); try { await api.startBot(); onUpdate(); } finally { setLoading(false); } };
  const handleStop  = async () => { setLoading(true); try { await api.stopBot();  onUpdate(); } finally { setLoading(false); } };
  const handleSave  = async () => { await api.updateConfig(edits); setEdits({}); onUpdate(); };
  const toggleAuto  = async () => { await api.updateConfig({ autoTradeEnabled: !config?.autoTradeEnabled }); onUpdate(); };

  const stats: { label: string; val: string; color?: string }[] = [
    { label: "MIN PROFIT",  val: config ? `$${config.minProfitUsd}` : "--", color: "c-yellow" },
    { label: "DYN MIN",     val: status?.dynamicMinProfitUsd ? `$${status.dynamicMinProfitUsd.toFixed(2)}` : "--", color: "c-orange" },
    { label: "CONFIDENCE",  val: config ? `${(config.minConfidence * 100).toFixed(0)}%` : "--" },
    { label: "GAS CAP",     val: config ? `${config.maxGasPriceGwei}g` : "--", color: "c-red" },
    { label: "SLIPPAGE",    val: config ? `${(config.maxSlippageBps/100).toFixed(2)}%` : "--" },
    { label: "GAS MULT",    val: config ? `${config.gasProfitMultiplier ?? 3}×` : "--" },
    { label: "MAX TRADES",  val: config ? String(config.maxConcurrentTrades) : "--" },
    { label: "RISK LIMIT",  val: config ? `$${config.riskLimitUsd}` : "--", color: "c-red" },
  ];

  return (
    <div className="bb-panel" style={{ height: "100%" }}>
      <div className="bb-panel-header">
        <span className="bb-label c-orange">COMMAND</span>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <div className={`dot ${running ? "dot-green dot-pulse" : "dot-red"}`} />
          <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: "0.1em" }} className={running ? "c-green" : "c-red"}>
            {running ? "ACTIVE" : "STOPPED"}
          </span>
        </div>
      </div>

      <div style={{ padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
        {/* Buttons */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
          <button className="bb-btn bb-btn-green" onClick={handleStart} disabled={running || loading}>▶ START</button>
          <button className="bb-btn bb-btn-red"   onClick={handleStop}  disabled={!running || loading}>■ STOP</button>
          <button className="bb-btn bb-btn-orange" onClick={onUpdate}>↺ SYNC</button>
        </div>

        {/* Auto Trade row */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid var(--border)" }}>
          <div>
            <div className="bb-label">AUTO EXECUTE</div>
            <div style={{ fontSize: 9, color: config?.autoTradeEnabled ? "var(--green)" : "var(--muted)" }}>
              {config?.autoTradeEnabled ? "ENABLED" : "DISABLED"}
            </div>
          </div>
          <button className={`bb-toggle ${config?.autoTradeEnabled ? "on" : ""}`} onClick={toggleAuto} />
        </div>

        {/* Flashbots */}
        <div style={{
          padding: "4px 8px",
          fontSize: 9,
          fontWeight: 600,
          letterSpacing: "0.1em",
          border: "1px solid",
          borderColor: (status?.flashbotsChains?.length ?? 0) > 0 ? "rgba(0,194,122,0.3)" : "rgba(245,106,0,0.3)",
          color: (status?.flashbotsChains?.length ?? 0) > 0 ? "var(--green)" : "var(--orange)",
          background: (status?.flashbotsChains?.length ?? 0) > 0 ? "var(--green-d)" : "var(--orange-d)",
        }}>
          {(status?.flashbotsChains?.length ?? 0) > 0
            ? `⚡ FLASHBOTS / CHAIN ${status?.flashbotsChains?.join(",")}`
            : "⚠ PUBLIC MEMPOOL — NO FLASHBOTS"}
        </div>

        {/* Stats grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderTop: "1px solid var(--border)", borderLeft: "1px solid var(--border)", marginTop: 2 }}>
          {stats.map(s => (
            <div key={s.label} className="bb-stat">
              <div className="bb-label">{s.label}</div>
              <div className={`bb-value-sm tabnum ${s.color ?? "c-text"}`}>{s.val}</div>
            </div>
          ))}
        </div>

        {/* Edit toggle */}
        <button className="bb-btn" style={{ width: "100%", marginTop: 2 }} onClick={() => setShowEdit(v => !v)}>
          ⚙ {showEdit ? "CLOSE" : "EDIT PARAMETERS"}
        </button>

        {showEdit && config && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingTop: 4 }}>
            {/* Chain presets */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 3 }}>
              {[
                { label: "ETH", minProfit: 200, maxGas: 100, conf: 0.78 },
                { label: "ARB", minProfit: 10,  maxGas: 1,   conf: 0.70 },
                { label: "BSC", minProfit: 5,   maxGas: 5,   conf: 0.65 },
              ].map(p => (
                <button key={p.label} className="bb-btn" onClick={() => setEdits(prev => ({
                  ...prev, minProfitUsd: p.minProfit, maxGasPriceGwei: p.maxGas, minConfidence: p.conf
                }))}>{p.label}</button>
              ))}
            </div>
            {([
              ["minProfitUsd",       "Min Profit USD"],
              ["minConfidence",      "Confidence (0-1)"],
              ["maxSlippageBps",     "Slippage BPS"],
              ["maxGasPriceGwei",    "Max Gas Gwei"],
              ["gasProfitMultiplier","Gas Multiplier"],
              ["riskLimitUsd",       "Risk Limit USD"],
              ["maxConcurrentTrades","Max Concurrent"],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <div className="bb-label" style={{ marginBottom: 2 }}>{label}</div>
                <input
                  type="number"
                  className="bb-input"
                  defaultValue={(config as any)[key]}
                  onChange={e => setEdits(prev => ({ ...prev, [key]: parseFloat(e.target.value) }))}
                />
              </div>
            ))}
            <button className="bb-btn bb-btn-green" onClick={handleSave} style={{ marginTop: 4 }}>✓ APPLY</button>
          </div>
        )}
      </div>
    </div>
  );
}
