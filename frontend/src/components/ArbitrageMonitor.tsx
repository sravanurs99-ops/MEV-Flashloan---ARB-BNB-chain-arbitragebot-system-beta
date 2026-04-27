"use client";
import { useState } from "react";
import { ArbitrageOpportunity } from "../lib/api";

const CHAIN: Record<number, string> = { 1: "ETH", 42161: "ARB", 56: "BSC" };
const CHAIN_COLOR: Record<number, string> = { 1: "var(--blue)", 42161: "var(--orange)", 56: "var(--yellow)" };

function fmtWei(w: string) {
  const n = parseFloat(w) / 1e18;
  if (n >= 1000) return `${(n / 1000).toFixed(2)}K`;
  if (n >= 1)    return n.toFixed(3);
  return n.toFixed(5);
}
function fmtAge(ts: number) {
  const ms = Date.now() - ts;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
function scoreColor(v: number) {
  return v >= 0.7 ? "var(--green)" : v >= 0.4 ? "var(--yellow)" : "var(--red)";
}
function MiniBar({ value, width = 36 }: { value: number; width?: number }) {
  return (
    <div style={{ width, height: 4, background: "var(--border)", display: "inline-block", verticalAlign: "middle" }}>
      <div style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height: "100%", background: scoreColor(value), transition: "width 0.3s" }} />
    </div>
  );
}

// Full expanded detail card for one opportunity
function OppDetail({ opp }: { opp: ArbitrageOpportunity }) {
  const scores = [
    { k: "PROFIT",    v: opp.score.profitScore },
    { k: "LIQUIDITY", v: opp.score.liquidityScore },
    { k: "SLIPPAGE",  v: opp.score.slippageScore },
    { k: "GAS",       v: opp.score.gasScore },
    { k: "MOMENTUM",  v: opp.score.momentumScore },
    { k: "OVERALL",   v: opp.score.overall },
  ];
  return (
    <tr>
      <td colSpan={10} style={{ padding: 0, borderBottom: "2px solid var(--orange)" }}>
        <div style={{ background: "rgba(245,106,0,0.06)", padding: "10px 14px", display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>

          {/* Score breakdown */}
          <div>
            <div className="bb-label" style={{ marginBottom: 5, color: "var(--orange)" }}>DECISION SCORES</div>
            {scores.map(s => (
              <div key={s.k} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                <span style={{ fontSize: 8, color: "var(--muted)", width: 60 }}>{s.k}</span>
                <MiniBar value={s.v} width={60} />
                <span className="tabnum" style={{ fontSize: 9, color: scoreColor(s.v), minWidth: 32 }}>
                  {(s.v * 100).toFixed(1)}%
                </span>
              </div>
            ))}
            <div style={{ marginTop: 6, fontSize: 9 }}>
              <span className="bb-label">CONFIDENCE </span>
              <span className="tabnum" style={{ color: scoreColor(opp.score.confidenceScore) }}>
                {(opp.score.confidenceScore * 100).toFixed(2)}%
              </span>
            </div>
          </div>

          {/* Swap path */}
          <div>
            <div className="bb-label" style={{ marginBottom: 5, color: "var(--orange)" }}>SWAP PATH ({opp.path.length} hops)</div>
            {opp.path.map((step, i) => (
              <div key={i} style={{ marginBottom: 4, fontSize: 9, borderLeft: "2px solid var(--border)", paddingLeft: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  <span className="c-orange" style={{ fontWeight: 700 }}>{step.tokenIn.symbol}</span>
                  <span className="c-muted">→</span>
                  <span className="c-green" style={{ fontWeight: 700 }}>{step.tokenOut.symbol}</span>
                  <span style={{ marginLeft: "auto", color: "var(--muted)", fontStyle: "italic" }}>{step.dex}</span>
                </div>
                <div style={{ display: "flex", gap: 10, marginTop: 2, color: "var(--muted)" }}>
                  <span>IMPACT: <span className="tabnum" style={{ color: step.priceImpact > 0.01 ? "var(--red)" : "var(--green)" }}>
                    {(step.priceImpact * 100).toFixed(4)}%
                  </span></span>
                  {step.poolAddress && <span>POOL: <span style={{ fontFamily: "monospace" }}>{step.poolAddress.slice(0,8)}…</span></span>}
                </div>
              </div>
            ))}
          </div>

          {/* Financials */}
          <div>
            <div className="bb-label" style={{ marginBottom: 5, color: "var(--orange)" }}>FINANCIALS</div>
            {[
              { label: "FLASH LOAN",    val: `${fmtWei(opp.flashLoanAmount)} ${opp.tokenIn.symbol}` },
              { label: "GROSS PROFIT",  val: `${fmtWei(opp.expectedProfit)} ETH` },
              { label: "GAS COST",      val: `${fmtWei(opp.gasCostEth)} ETH` },
              { label: "NET PROFIT",    val: `$${opp.netProfitUsd.toFixed(4)}`, color: opp.netProfitUsd > 0 ? "var(--green)" : "var(--red)" },
              { label: "GAS (USD)",     val: opp.estimatedGasUsd != null ? `$${opp.estimatedGasUsd.toFixed(4)}` : "—" },
              { label: "AGE",           val: fmtAge(opp.detectedAt) },
              { label: "BLOCK",         val: `#${opp.blockNumber}` },
            ].map(r => (
              <div key={r.label} style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid var(--border)", padding: "2px 0", fontSize: 9 }}>
                <span className="bb-label">{r.label}</span>
                <span className="tabnum" style={{ color: r.color ?? "var(--text)" }}>{r.val}</span>
              </div>
            ))}
            {opp.score.rejectReason && (
              <div style={{ marginTop: 6, padding: "3px 6px", background: "rgba(229,56,59,0.1)", border: "1px solid rgba(229,56,59,0.3)", fontSize: 9, color: "var(--red)", wordBreak: "break-word" }}>
                ⚠ {opp.score.rejectReason}
              </div>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}

export function ArbitrageMonitor({ opportunities, onExecute }: {
  opportunities: ArbitrageOpportunity[];
  onExecute: (id: string) => Promise<void> | void;
}) {
  const [executing, setExecuting]   = useState<string | null>(null);
  const [expanded, setExpanded]     = useState<string | null>(null);
  const [filter, setFilter]         = useState<"all" | "positive">("all");
  const [sortKey, setSortKey]       = useState<"profit" | "conf" | "age">("profit");

  const base = filter === "positive" ? opportunities.filter(o => o.netProfitUsd > 0) : opportunities;
  const sorted = [...base].sort((a, b) => {
    if (sortKey === "conf")   return b.score.confidenceScore - a.score.confidenceScore;
    if (sortKey === "age")    return a.detectedAt - b.detectedAt;
    return b.netProfitUsd - a.netProfitUsd;
  });

  async function exec(id: string) {
    setExecuting(id);
    try { await onExecute(id); } finally { setExecuting(null); }
  }

  return (
    <div className="bb-panel">
      {/* Header */}
      <div className="bb-panel-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="bb-label c-orange">ARBITRAGE ENGINE</span>
          <div className="dot dot-orange dot-pulse" />
          <span style={{ fontSize: 9, color: "var(--muted)" }}>{sorted.length} opportunities</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="bb-label">FILTER:</span>
          <button className={`bb-btn ${filter === "all" ? "bb-btn-orange" : ""}`} onClick={() => setFilter("all")}>ALL</button>
          <button className={`bb-btn ${filter === "positive" ? "bb-btn-green" : ""}`} onClick={() => setFilter("positive")}>+PROFIT</button>
          <span className="bb-label" style={{ marginLeft: 8 }}>SORT:</span>
          <button className={`bb-btn ${sortKey === "profit" ? "bb-btn-orange" : ""}`} onClick={() => setSortKey("profit")}>PROFIT</button>
          <button className={`bb-btn ${sortKey === "conf" ? "bb-btn-orange" : ""}`} onClick={() => setSortKey("conf")}>CONF</button>
          <button className={`bb-btn ${sortKey === "age" ? "bb-btn-orange" : ""}`} onClick={() => setSortKey("age")}>AGE</button>
        </div>
      </div>

      <div style={{ overflowX: "auto", overflowY: "auto", maxHeight: 400 }}>
        <table className="bb-table">
          <thead>
            <tr>
              <th style={{ width: 16 }}></th>
              <th>CHAIN</th>
              <th>ROUTE</th>
              <th style={{ textAlign: "right" }}>NET PROFIT</th>
              <th style={{ textAlign: "right" }}>LOAN</th>
              <th>CONF%</th>
              <th>P·L·S·G</th>
              <th>AGE</th>
              <th>STATUS</th>
              <th style={{ textAlign: "center" }}>EXEC</th>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={10} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>
                  ⟳ SCANNING MEMPOOL — NO OPPORTUNITIES DETECTED
                </td>
              </tr>
            ) : sorted.map(opp => {
              const isExpanded = expanded === opp.id;
              const route = opp.path.map(s => s.tokenIn.symbol).join("→")
                + "→" + (opp.path[opp.path.length - 1]?.tokenOut.symbol ?? "?");
              const dexes = opp.path.map(s => s.dex).join("→");
              const chainCol = CHAIN_COLOR[opp.chainId] ?? "var(--muted)";
              const profit = opp.netProfitUsd;
              const conf = opp.score.confidenceScore;
              const hasWarning = !!opp.score.rejectReason;
              const isExec = executing === opp.id;

              return (
                <>
                  <tr
                    key={opp.id}
                    style={{
                      cursor: "pointer",
                      background: isExpanded ? "rgba(245,106,0,0.05)" : undefined,
                      borderLeft: isExpanded ? "2px solid var(--orange)" : "2px solid transparent",
                    }}
                    onClick={() => setExpanded(isExpanded ? null : opp.id)}
                  >
                    <td style={{ color: "var(--muted)", fontSize: 8 }}>{isExpanded ? "▼" : "▶"}</td>
                    <td>
                      <span style={{ fontSize: 9, fontWeight: 700, padding: "1px 5px", background: chainCol, color: "#000", letterSpacing: "0.08em" }}>
                        {CHAIN[opp.chainId] ?? opp.chainId}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontSize: 10, color: "var(--text)", fontWeight: 600 }}>{route}</div>
                      <div style={{ fontSize: 8, color: "var(--muted)" }}>{dexes}</div>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <span className="tabnum" style={{ fontSize: 13, fontWeight: 700, color: profit > 0 ? "var(--green)" : "var(--red)" }}>
                        ${profit.toFixed(4)}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <span className="tabnum" style={{ fontSize: 9, color: "var(--muted)" }}>
                        {fmtWei(opp.flashLoanAmount)} {opp.tokenIn.symbol}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <span className="tabnum" style={{ fontSize: 10, fontWeight: 700, color: scoreColor(conf), minWidth: 36 }}>
                          {(conf * 100).toFixed(1)}%
                        </span>
                        <MiniBar value={conf} width={40} />
                      </div>
                    </td>
                    <td>
                      {/* Mini 4-bar score display P·L·S·G */}
                      <div style={{ display: "flex", gap: 3, alignItems: "flex-end" }}>
                        {[
                          { v: opp.score.profitScore,    t: "P" },
                          { v: opp.score.liquidityScore, t: "L" },
                          { v: opp.score.slippageScore,  t: "S" },
                          { v: opp.score.gasScore,       t: "G" },
                        ].map(({ v, t }) => (
                          <div key={t} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1 }}>
                            <div style={{ width: 6, height: Math.round(v * 16), background: scoreColor(v), minHeight: 2 }} />
                            <span style={{ fontSize: 7, color: "var(--muted)" }}>{t}</span>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td>
                      <span className="tabnum" style={{ fontSize: 9, color: "var(--muted)" }}>{fmtAge(opp.detectedAt)}</span>
                    </td>
                    <td>
                      {hasWarning ? (
                        <span style={{ fontSize: 8, color: "var(--yellow)", cursor: "help" }} title={opp.score.rejectReason}>
                          ⚠ WARN
                        </span>
                      ) : (
                        <span style={{ fontSize: 8, color: "var(--green)" }}>✓ READY</span>
                      )}
                    </td>
                    <td style={{ textAlign: "center" }} onClick={e => e.stopPropagation()}>
                      <button
                        className="bb-btn bb-btn-green"
                        onClick={() => exec(opp.id)}
                        disabled={isExec}
                        style={{ padding: "2px 10px", fontSize: 9, fontWeight: 700 }}
                      >
                        {isExec ? "…" : "⚡ EXEC"}
                      </button>
                    </td>
                  </tr>
                  {isExpanded && <OppDetail key={`${opp.id}-detail`} opp={opp} />}
                </>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Summary stats bar */}
      {opportunities.length > 0 && (
        <div style={{ display: "flex", gap: 16, padding: "5px 10px", borderTop: "1px solid var(--border)", background: "var(--surface2)" }}>
          {[
            { label: "DETECTED",    val: String(opportunities.length) },
            { label: "+PROFIT",     val: String(opportunities.filter(o => o.netProfitUsd > 0).length), color: "c-green" },
            { label: "BEST",        val: `$${Math.max(...opportunities.map(o => o.netProfitUsd)).toFixed(4)}`, color: "c-green" },
            { label: "AVG CONF",    val: `${((opportunities.reduce((a, o) => a + o.score.confidenceScore, 0) / opportunities.length) * 100).toFixed(1)}%` },
            { label: "WARNED",      val: String(opportunities.filter(o => o.score.rejectReason).length), color: "c-yellow" },
          ].map(s => (
            <div key={s.label}>
              <span className="bb-label">{s.label} </span>
              <span className={`tabnum bb-value-sm ${s.color ?? ""}`}>{s.val}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
