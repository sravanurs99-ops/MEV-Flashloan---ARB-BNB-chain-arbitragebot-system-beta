"use client";
import { useState } from "react";
import { TradeRecord } from "../lib/api";

const STATUS_COLOR: Record<string, string> = {
  included:  "var(--green)", submitted: "var(--blue)",
  bundling:  "var(--blue)",  simulating:"var(--yellow)",
  pending:   "var(--muted)", failed:    "var(--red)", reverted: "var(--red)",
};

function TradeRow({ trade }: { trade: TradeRecord }) {
  const [expanded, setExpanded] = useState(false);
  const profitEth = trade.actualProfit ? Number(trade.actualProfit) / 1e18 : null;
  const sc = STATUS_COLOR[trade.status] ?? "var(--muted)";
  const chain: Record<number, string> = { 1: "ETH", 42161: "ARB", 56: "BSC" };

  return (
    <>
      <tr onClick={() => setExpanded(v => !v)} style={{ cursor: "pointer" }}>
        <td style={{ color: "var(--muted)", fontSize: 8 }}>{expanded ? "▼" : "▶"}</td>
        <td>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <div className="dot" style={{ background: sc, boxShadow: `0 0 4px ${sc}` }} />
            <span style={{ fontSize: 9, fontWeight: 600, color: sc, letterSpacing: "0.08em" }}>{trade.status.toUpperCase()}</span>
          </div>
        </td>
        <td><span style={{ fontSize: 9, color: "var(--muted)", fontFamily: "monospace" }}>{trade.id.slice(0,8)}</span></td>
        <td>
          {profitEth !== null
            ? <span className="tabnum" style={{ fontSize: 11, fontWeight: 600, color: profitEth >= 0 ? "var(--green)" : "var(--red)" }}>{profitEth >= 0 ? "+" : ""}{profitEth.toFixed(5)}</span>
            : <span style={{ color: "var(--muted)" }}>—</span>}
        </td>
        <td><span className="tabnum c-muted" style={{ fontSize: 9 }}>{trade.gasUsed ? Number(trade.gasUsed).toLocaleString() : "—"}</span></td>
        <td>
          <span className="tabnum" style={{ fontSize: 9, color: trade.executionTimeMs && trade.executionTimeMs < 1000 ? "var(--green)" : trade.executionTimeMs && trade.executionTimeMs < 3000 ? "var(--yellow)" : "var(--red)" }}>
            {trade.executionTimeMs ? `${trade.executionTimeMs}ms` : "—"}
          </span>
        </td>
        <td><span className="tabnum c-muted" style={{ fontSize: 9 }}>{new Date(trade.createdAt).toISOString().slice(11,23)}</span></td>
        <td>
          {trade.txHash && (
            <a href={`https://etherscan.io/tx/${trade.txHash}`} target="_blank" rel="noopener noreferrer"
              onClick={e => e.stopPropagation()} className="c-orange" style={{ fontSize: 9 }}>↗</a>
          )}
        </td>
      </tr>

      {expanded && (
        <tr>
          <td colSpan={8} style={{ background: "rgba(245,106,0,0.04)", borderBottom: "1px solid var(--border)" }}>
            <div style={{ padding: "8px 12px", display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, fontSize: 10 }}>
              <div>
                <div className="bb-label" style={{ marginBottom: 4 }}>DECISION SCORES</div>
                {[
                  ["PROFIT",    trade.score.profitScore],
                  ["LIQUIDITY", trade.score.liquidityScore],
                  ["SLIPPAGE",  trade.score.slippageScore],
                  ["GAS",       trade.score.gasScore],
                  ["OVERALL",   trade.score.overall],
                ].map(([l, v]) => (
                  <div key={l as string} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <span style={{ fontSize: 8, color: "var(--muted)", width: 50 }}>{l}</span>
                    <div className="bb-bar" style={{ flex: 1 }}>
                      <div className="bb-bar-fill" style={{ width: `${(v as number)*100}%`, background: (v as number) >= 0.7 ? "var(--green)" : (v as number) >= 0.4 ? "var(--yellow)" : "var(--red)" }} />
                    </div>
                    <span className="tabnum" style={{ fontSize: 8, color: "var(--muted)", width: 28, textAlign: "right" }}>{((v as number)*100).toFixed(0)}%</span>
                  </div>
                ))}
              </div>
              <div>
                <div className="bb-label" style={{ marginBottom: 4 }}>SWAP PATH</div>
                {trade.path.map((step, i) => (
                  <div key={i} style={{ marginBottom: 2, fontSize: 9 }}>
                    <span className="c-orange">{step.tokenIn.symbol}</span>
                    <span className="c-muted"> → </span>
                    <span className="c-green">{step.tokenOut.symbol}</span>
                    <span className="c-muted"> @ {step.dex} </span>
                    <span className="c-muted">({(step.priceImpact*100).toFixed(3)}%)</span>
                  </div>
                ))}
              </div>
              <div>
                <div className="bb-label" style={{ marginBottom: 4 }}>TRANSACTION</div>
                {trade.txHash && <div style={{ marginBottom: 2 }}><span className="c-muted">TX: </span><span style={{ fontFamily: "monospace", fontSize: 9 }}>{trade.txHash.slice(0,16)}…</span></div>}
                {trade.blockNumber && <div style={{ marginBottom: 2 }}><span className="c-muted">BLOCK: </span><span className="c-orange tabnum">#{trade.blockNumber}</span></div>}
                {trade.error && <div style={{ color: "var(--red)", fontSize: 9, marginTop: 4, fontFamily: "monospace", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{trade.error}</div>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function TradeLog({ trades, total, onLoadMore }: { trades: TradeRecord[]; total: number; onLoadMore: () => void }) {
  return (
    <div className="bb-panel" style={{ height: "100%" }}>
      <div className="bb-panel-header">
        <span className="bb-label c-orange">TRADE LOG</span>
        <span style={{ fontSize: 9, color: "var(--muted)" }}>{total} total</span>
      </div>
      <div style={{ overflowX: "auto", overflowY: "auto", maxHeight: 320 }}>
        <table className="bb-table">
          <thead>
            <tr>
              <th style={{ width: 16 }}></th>
              <th>STATUS</th>
              <th>ID</th>
              <th>PROFIT (ETH)</th>
              <th>GAS USED</th>
              <th>EXEC TIME</th>
              <th>TIME</th>
              <th>TX</th>
            </tr>
          </thead>
          <tbody>
            {trades.length === 0 ? (
              <tr><td colSpan={8} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>NO TRADES YET</td></tr>
            ) : trades.map(t => <TradeRow key={t.id} trade={t} />)}
          </tbody>
        </table>
      </div>
      {trades.length < total && (
        <div style={{ padding: "6px 10px", borderTop: "1px solid var(--border)" }}>
          <button className="bb-btn" style={{ width: "100%" }} onClick={onLoadMore}>
            LOAD MORE ({total - trades.length} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
