"use client";
import { useState } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from "recharts";
import { format } from "date-fns";
import { PnLSnapshot, PnLDataPoint } from "../lib/api";

const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: "var(--surface2)", border: "1px solid var(--border)", padding: "6px 10px", fontSize: 10 }}>
      <div className="c-muted">{label ? format(label, "MMM d HH:mm") : ""}</div>
      <div className="c-green tabnum" style={{ fontWeight: 600 }}>${payload[0]?.value?.toFixed(2)}</div>
    </div>
  );
};

export function PnLChart({ pnl, chart, onPeriodChange }: { pnl: PnLSnapshot | null; chart: PnLDataPoint[]; onPeriodChange: (p: string) => void }) {
  const [period, setPeriod] = useState("24h");
  const isPos = (pnl?.totalProfitUsd ?? 0) >= 0;

  const stats: { label: string; val: string; color: string; big?: boolean }[] = [
    { label: "TOTAL PNL",  val: `$${(pnl?.totalProfitUsd ?? 0).toFixed(2)}`,   color: isPos ? "c-green" : "c-red", big: true },
    { label: "24H PNL",    val: `$${(pnl?.dailyProfitUsd ?? 0).toFixed(2)}`,   color: (pnl?.dailyProfitUsd ?? 0) >= 0 ? "c-green" : "c-red" },
    { label: "WIN RATE",   val: `${((pnl?.winRate ?? 0)*100).toFixed(1)}%`,     color: "c-yellow" },
    { label: "TRADES",     val: `${pnl?.successfulTrades ?? 0}/${pnl?.totalTrades ?? 0}`, color: "c-text" },
    { label: "AVG TRADE",  val: `$${(pnl?.avgProfitPerTrade ?? 0).toFixed(2)}`, color: "c-text" },
    { label: "BEST TRADE", val: `$${(pnl?.bestTrade ?? 0).toFixed(2)}`,         color: "c-green" },
  ];

  return (
    <div className="bb-panel" style={{ height: "100%" }}>
      <div className="bb-panel-header">
        <span className="bb-label c-orange">PNL ANALYTICS</span>
        <div style={{ display: "flex", gap: 4 }}>
          {["24h","7d","30d"].map(p => (
            <button key={p} className={`bb-btn ${period === p ? "bb-btn-orange" : ""}`} style={{ padding: "2px 6px" }}
              onClick={() => { setPeriod(p); onPeriodChange(p); }}>{p}</button>
          ))}
        </div>
      </div>

      {/* KPI strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", borderBottom: "1px solid var(--border)", borderLeft: "1px solid var(--border)" }}>
        {stats.map(s => (
          <div key={s.label} className="bb-stat">
            <div className="bb-label">{s.label}</div>
            <div className={`tabnum ${s.color} ${s.big ? "bb-value" : "bb-value-sm"}`}>{s.val}</div>
          </div>
        ))}
      </div>

      {/* Chart area */}
      <div style={{ height: 140, padding: "8px 4px 0" }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chart} margin={{ top: 2, right: 8, bottom: 2, left: 40 }}>
            <defs>
              <linearGradient id="bbGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%"  stopColor="var(--orange)" stopOpacity={0.25} />
                <stop offset="95%" stopColor="var(--orange)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="2 4" />
            <XAxis dataKey="timestamp" tickFormatter={ts => format(ts, "HH:mm")}
              tick={{ fill: "var(--muted)", fontSize: 9 }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={v => `$${v.toFixed(0)}`}
              tick={{ fill: "var(--muted)", fontSize: 9 }} axisLine={false} tickLine={false} width={38} />
            <Tooltip content={<CustomTooltip />} />
            <ReferenceLine y={0} stroke="rgba(229,56,59,0.4)" strokeDasharray="3 3" />
            <Area type="monotone" dataKey="cumProfitUsd" stroke="var(--orange)" strokeWidth={1.5}
              fill="url(#bbGrad)" dot={false} activeDot={{ r: 3, fill: "var(--orange)" }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* Per-trade sparkline */}
      {chart.length > 0 && (
        <div style={{ height: 40, borderTop: "1px solid var(--border)" }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chart} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="spGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="var(--blue)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--blue)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area type="monotone" dataKey="tradeProfit" stroke="var(--blue)" strokeWidth={1}
                fill="url(#spGrad)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
