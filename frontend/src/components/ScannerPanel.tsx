"use client";
import { useState, useRef, useEffect, useMemo } from "react";
import { ArbitrageOpportunity, LogEntry, SystemHealth } from "../lib/api";

// ── Unified feed entry type ────────────────────────────────────────────────
type EntryKind =
  | "pool_tick"
  | "spread_check"
  | "gate_fail"
  | "sim_start"
  | "tri_scan"
  | "decision";

interface FeedEntry {
  key:     string;
  kind:    EntryKind;
  ts:      number;
  chain:   number;
  // universal
  pair?:       string;
  dex1?:       string;
  dex2?:       string;
  dex3?:       string;
  // pool_tick
  price?:      string;
  block?:      number;
  poolAddr?:   string;
  siblings?:   number;
  token0?:     string;
  token1?:     string;
  // spread_check
  diffBps?:    number;
  minBps?:     number;
  passed?:     boolean;
  // gate_fail
  gate?:       string;
  token?:      string;
  ageMs?:      number;
  flashSource?: string;
  maxBorrowable?: string;
  // sim_start / tri_scan
  flashFeeBps?:     number;
  maxBorrowableEth?: string;
  // decision (DecisionEngine)
  route?:      string;
  netProfitUsd?: number;
  overall?:    number;
  confidence?: number;
  P?: number; L?: number; S?: number; G?: number;
  exec?:       boolean;
  reason?:     string;
  strategy?:   string;
  highRisk?:   boolean;
}

// ── Constants ──────────────────────────────────────────────────────────────
const CHAIN_LABEL: Record<number, string> = { 1: "ETH", 42161: "ARB", 56: "BSC" };
const CHAIN_BG:    Record<number, string> = { 1: "#627eea", 42161: "#28a0f0", 56: "#f3ba2f" };

const STG_ABBR: Record<string, string> = {
  stablecoin_imbalance: "STA",
  bnb_base_pair:        "BNB",
  triangular:           "TRI",
};
const STG_COLOR: Record<string, string> = {
  STA: "#00d4ff", BNB: "#f3ba2f", TRI: "#a855f7",
};

const GATE_SHORT: Record<string, string> = {
  GATE_A_STALE:    "STALE",
  GATE_C_HIGHRISK: "HIGHRISK",
  GATE_D_NO_FLASH: "NO_FLASH",
  PROFIT_BELOW_MIN:       "PROF<MIN",
  HOP_SLIPPAGE_EXCEEDED:  "HOP_SLIP",
  NET_LOSS:               "NET_LOSS",
  STALE:                  "STALE",
  TRADE_SIZE_EXCEEDS_MAX: "SZ>MAX",
  TRADE_SIZE_BELOW_MIN:   "SZ<MIN",
  AUTO_TRADE_DISABLED:    "AUTO_OFF",
};

const GATE_COLOR_MAP: Record<string, string> = {
  GATE_A_STALE:    "var(--muted)",
  GATE_C_HIGHRISK: "var(--yellow)",
  GATE_D_NO_FLASH: "var(--orange)",
  PROFIT_BELOW_MIN: "var(--orange)",
  HOP_SLIPPAGE_EXCEEDED: "var(--red)",
  NET_LOSS: "var(--red)",
  STALE: "var(--muted)",
  TRADE_SIZE_EXCEEDS_MAX: "var(--muted)",
  TRADE_SIZE_BELOW_MIN: "var(--muted)",
  AUTO_TRADE_DISABLED: "var(--muted)",
};

// ── Log parsers ────────────────────────────────────────────────────────────
function parseEntry(log: LogEntry, idx: number): FeedEntry | null {
  const d = log.data as Record<string, unknown> | undefined;
  if (!d) return null;

  const base = {
    key:   `${log.timestamp}-${idx}`,
    ts:    log.timestamp,
    chain: Number(d.chain ?? 56),
  };

  if (log.source === "Scanner") {
    const t = String(d.type ?? "");
    if (t === "pool_tick") {
      return {
        ...base,
        kind:     "pool_tick",
        pair:     String(d.pair ?? ""),
        dex1:     String(d.dex ?? ""),
        token0:   String(d.token0 ?? ""),
        token1:   String(d.token1 ?? ""),
        price:    String(d.price ?? ""),
        block:    Number(d.block ?? 0),
        poolAddr: String(d.poolAddr ?? ""),
        siblings: Number(d.siblings ?? 0),
      };
    }
    if (t === "spread_check") {
      return {
        ...base,
        kind:    "spread_check",
        pair:    String(d.pair ?? ""),
        dex1:    String(d.dex1 ?? ""),
        dex2:    String(d.dex2 ?? ""),
        diffBps: Number(d.diffBps ?? 0),
        minBps:  Number(d.minBps ?? 30),
        passed:  Boolean(d.passed),
      };
    }
    if (t === "gate_fail") {
      return {
        ...base,
        kind:           "gate_fail",
        gate:           String(d.gate ?? ""),
        pair:           String(d.pair ?? ""),
        dex1:           String(d.dex1 ?? ""),
        dex2:           String(d.dex2 ?? ""),
        token:          String(d.token ?? ""),
        ageMs:          Number(d.ageMs ?? 0),
        flashSource:    String(d.flashSource ?? ""),
        maxBorrowable:  String(d.maxBorrowable ?? ""),
        diffBps:        Number(d.diffBps ?? 0),
        minBps:         Number(d.minBps ?? 0),
      };
    }
    if (t === "sim_start") {
      return {
        ...base,
        kind:             "sim_start",
        pair:             String(d.pair ?? ""),
        dex1:             String(d.dex1 ?? ""),
        dex2:             String(d.dex2 ?? ""),
        flashSource:      String(d.flashSource ?? ""),
        flashFeeBps:      Number(d.flashFeeBps ?? 0),
        maxBorrowableEth: String(d.maxBorrowableEth ?? ""),
      };
    }
    if (t === "tri_scan") {
      return {
        ...base,
        kind:        "tri_scan",
        pair:        String(d.pair ?? ""),
        dex1:        String(d.dex1 ?? ""),
        dex2:        String(d.dex2 ?? ""),
        dex3:        String(d.dex3 ?? ""),
        flashSource: String(d.flashSource ?? ""),
      };
    }
    return null;
  }

  if (log.source === "DecisionEngine") {
    if (typeof d.exec === "undefined") return null;
    const match = log.message.match(/^\[([0-9a-f]+)\] (.+)$/i);
    if (!match) return null;
    return {
      ...base,
      kind:         "decision",
      route:        match[2],
      netProfitUsd: parseFloat(String(d.netProfitUsd ?? "0")),
      overall:      parseFloat(String(d.overall ?? "0")),
      confidence:   parseFloat(String(d.confidence ?? "0").replace("%", "")),
      P:            parseFloat(String(d.P ?? "0")),
      L:            parseFloat(String(d.L ?? "0")),
      S:            parseFloat(String(d.S ?? "0")),
      G:            parseFloat(String(d.G ?? "0")),
      exec:         Boolean(d.exec),
      reason:       String(d.reason ?? "ok"),
      strategy:     String(d.strategy ?? ""),
      highRisk:     Boolean(d.highRisk),
    };
  }

  return null;
}

// ── Helpers ────────────────────────────────────────────────────────────────
function scoreColor(v: number) {
  return v >= 0.7 ? "var(--green)" : v >= 0.4 ? "var(--yellow)" : "var(--red)";
}
function fmtAge(ts: number) {
  const ms = Date.now() - ts;
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m`;
}
function fmtWei(w: string) {
  const n = parseFloat(w) / 1e18;
  if (isNaN(n)) return "?";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  if (n >= 1)    return n.toFixed(2);
  return n.toFixed(4);
}

// ── Row config per kind ────────────────────────────────────────────────────
function rowStyle(e: FeedEntry): { borderColor: string; bg: string; opacity: number } {
  switch (e.kind) {
    case "pool_tick":    return { borderColor: "transparent",     bg: "transparent",             opacity: 0.55 };
    case "spread_check": return e.passed
      ? { borderColor: "var(--green)",  bg: "rgba(39,174,96,0.04)",  opacity: 1 }
      : { borderColor: "transparent",   bg: "transparent",           opacity: 0.65 };
    case "gate_fail":    return { borderColor: GATE_COLOR_MAP[e.gate ?? ""] ?? "var(--muted)", bg: "rgba(229,56,59,0.04)", opacity: 0.85 };
    case "sim_start":    return { borderColor: "#00d4ff",          bg: "rgba(0,212,255,0.04)",  opacity: 1 };
    case "tri_scan":     return { borderColor: "#a855f7",          bg: "rgba(168,85,247,0.04)", opacity: 1 };
    case "decision":     return e.exec
      ? { borderColor: "var(--green)",  bg: "rgba(39,174,96,0.07)",  opacity: 1 }
      : { borderColor: "var(--red)",    bg: "rgba(229,56,59,0.04)",  opacity: 0.85 };
    default:             return { borderColor: "transparent",     bg: "transparent",             opacity: 1 };
  }
}

function kindIcon(e: FeedEntry): { icon: string; color: string } {
  switch (e.kind) {
    case "pool_tick":    return { icon: "●", color: "var(--muted)" };
    case "spread_check": return e.passed
      ? { icon: "↗", color: "var(--green)" }
      : { icon: "─", color: "var(--muted)" };
    case "gate_fail":    return { icon: "✗", color: GATE_COLOR_MAP[e.gate ?? ""] ?? "var(--red)" };
    case "sim_start":    return { icon: "⟶", color: "#00d4ff" };
    case "tri_scan":     return { icon: "△", color: "#a855f7" };
    case "decision":     return e.exec
      ? { icon: "✓", color: "var(--green)" }
      : { icon: "✗", color: "var(--red)" };
    default:             return { icon: "·", color: "var(--muted)" };
  }
}

// Row content columns: [main label, detail]
function rowContent(e: FeedEntry): { main: string; detail: string; detailColor: string } {
  switch (e.kind) {
    case "pool_tick":
      return {
        main:        `${e.dex1}  ${e.pair}`,
        detail:      `p:${e.price}  blk#${e.block}  ${e.siblings}sib`,
        detailColor: "var(--muted)",
      };
    case "spread_check": {
      const bps    = e.diffBps ?? 0;
      const min    = e.minBps  ?? 30;
      const op     = e.passed ? "≥" : "<";
      const clr    = e.passed ? "var(--green)" : "var(--muted)";
      return {
        main:        `${e.dex1} ↔ ${e.dex2}  ${e.pair}`,
        detail:      `${bps}bps ${op} ${min}`,
        detailColor: clr,
      };
    }
    case "gate_fail": {
      const label = GATE_SHORT[e.gate ?? ""] ?? (e.gate ?? "");
      let detail = "";
      if (e.gate === "GATE_A_STALE")    detail = `${e.ageMs}ms old`;
      else if (e.gate === "GATE_D_NO_FLASH") detail = `${e.flashSource} ${e.maxBorrowable}`;
      else if (e.gate === "GATE_C_HIGHRISK") detail = `${e.diffBps}bps < ${e.minBps}`;
      else detail = e.pair ?? "";
      return {
        main:        `${label}  ${e.dex1}↔${e.dex2}  ${e.pair}`,
        detail,
        detailColor: GATE_COLOR_MAP[e.gate ?? ""] ?? "var(--muted)",
      };
    }
    case "sim_start":
      return {
        main:        `SIM  ${e.dex1}→${e.dex2}  ${e.pair}`,
        detail:      `flash:${e.flashSource} ${e.flashFeeBps}bps  max:${e.maxBorrowableEth}`,
        detailColor: "#00d4ff",
      };
    case "tri_scan":
      return {
        main:        `TRI  ${e.dex1}→${e.dex2}→${e.dex3}  ${e.pair}`,
        detail:      `flash:${e.flashSource}`,
        detailColor: "#a855f7",
      };
    case "decision": {
      const profit  = e.netProfitUsd ?? 0;
      const profStr = `${profit >= 0 ? "+" : ""}$${Math.abs(profit).toFixed(2)}`;
      const key     = Object.keys(GATE_SHORT).find(k => (e.reason ?? "").startsWith(k));
      const reason  = e.exec ? "EXEC" : (key ? GATE_SHORT[key] : (e.reason ?? "").slice(0, 12));
      return {
        main:        e.route ?? "",
        detail:      `${profStr}  sc:${(e.overall ?? 0).toFixed(3)}  ${(e.confidence ?? 0).toFixed(0)}%  ${reason}`,
        detailColor: e.exec ? "var(--green)" : "var(--red)",
      };
    }
    default: return { main: "", detail: "", detailColor: "var(--muted)" };
  }
}

// ── Score bars ─────────────────────────────────────────────────────────────
function MiniBar({ value, width = 36, color }: { value: number; width?: number; color?: string }) {
  const c   = color ?? scoreColor(value);
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div style={{ width, height: 3, background: "var(--border)", display: "inline-block", verticalAlign: "middle", borderRadius: 2 }}>
      <div style={{ width: `${pct}%`, height: "100%", background: c, borderRadius: 2, transition: "width 0.3s" }} />
    </div>
  );
}

function ChainBadge({ chainId }: { chainId: number }) {
  return (
    <span style={{
      fontSize: 8, fontWeight: 700, padding: "1px 4px", flexShrink: 0,
      background: CHAIN_BG[chainId] ?? "#555",
      color: "#000", letterSpacing: "0.06em", borderRadius: 2,
    }}>
      {CHAIN_LABEL[chainId] ?? chainId}
    </span>
  );
}

function StratBadge({ strategy }: { strategy: string }) {
  const abbr  = STG_ABBR[strategy] ?? "";
  if (!abbr) return null;
  const color = STG_COLOR[abbr] ?? "var(--muted)";
  return (
    <span style={{
      fontSize: 8, padding: "0 4px", letterSpacing: "0.05em", borderRadius: 2, flexShrink: 0,
      background: `${color}22`, border: `1px solid ${color}55`, color,
    }}>
      {abbr}
    </span>
  );
}

function ScoreBars({ P = 0, L = 0, S = 0, G = 0 }: { P?: number; L?: number; S?: number; G?: number }) {
  return (
    <div style={{ display: "flex", gap: 2, alignItems: "flex-end", flexShrink: 0 }}>
      {([["P", P], ["L", L], ["S", S], ["G", G]] as [string, number][]).map(([t, v]) => (
        <div key={t} title={`${t}: ${(v * 100).toFixed(0)}%`}
          style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div style={{ width: 5, height: Math.max(2, Math.round(v * 12)), background: scoreColor(v) }} />
          <span style={{ fontSize: 6, color: "var(--muted)" }}>{t}</span>
        </div>
      ))}
    </div>
  );
}

// ── Expanded detail for decision entries ───────────────────────────────────
function DecisionDetail({ e, opp }: { e: FeedEntry; opp?: ArbitrageOpportunity }) {
  return (
    <div style={{ padding: "6px 10px 6px 28px", background: "rgba(245,106,0,0.06)", borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
        {/* Scores */}
        <div>
          <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 4, fontSize: 8 }}>SCORES</div>
          {[
            ["PROFIT",    e.P ?? 0],
            ["LIQUIDITY", e.L ?? 0],
            ["SLIPPAGE",  e.S ?? 0],
            ["GAS",       e.G ?? 0],
            ["OVERALL",   e.overall ?? 0],
            ["CONFIDENCE",(e.confidence ?? 0) / 100],
          ].map(([k, v]) => (
            <div key={k as string} style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 2 }}>
              <span style={{ fontSize: 7, color: "var(--muted)", width: 58 }}>{k}</span>
              <MiniBar value={v as number} width={55} />
              <span style={{ fontSize: 8, color: scoreColor(v as number), minWidth: 28 }}>
                {((v as number) * 100).toFixed(0)}%
              </span>
            </div>
          ))}
        </div>
        {/* Swap path */}
        {opp && (
          <div>
            <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 4, fontSize: 8 }}>SWAP PATH ({opp.path.length} hops)</div>
            {opp.path.map((step, i) => (
              <div key={i} style={{ borderLeft: "2px solid var(--border)", paddingLeft: 5, marginBottom: 3, fontSize: 8 }}>
                <span style={{ color: "var(--orange)", fontWeight: 700 }}>{step.tokenIn.symbol}</span>
                <span style={{ color: "var(--muted)" }}> → </span>
                <span style={{ color: "var(--green)", fontWeight: 700 }}>{step.tokenOut.symbol}</span>
                <span style={{ color: "var(--muted)", fontSize: 7 }}> @{step.dex}</span>
                <div style={{ fontSize: 7, color: step.priceImpact > 0.005 ? "var(--red)" : "var(--muted)", marginTop: 1 }}>
                  impact: {(step.priceImpact * 100).toFixed(4)}%
                  {step.poolAddress && <span style={{ marginLeft: 8 }}>{step.poolAddress.slice(0, 8)}…</span>}
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Reason */}
        <div>
          <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 4, fontSize: 8 }}>DECISION</div>
          <div style={{ fontSize: 9, color: e.exec ? "var(--green)" : "var(--red)", fontWeight: 700, marginBottom: 4 }}>
            {e.exec ? "✓ SHOULD EXECUTE" : "✗ REJECTED"}
          </div>
          {e.reason && e.reason !== "ok" && (
            <div style={{ fontSize: 8, color: "var(--red)", wordBreak: "break-all", padding: "3px 5px", background: "rgba(229,56,59,0.08)", borderRadius: 3 }}>
              {e.reason}
            </div>
          )}
          {e.strategy && (
            <div style={{ marginTop: 6 }}>
              <span className="bb-label">STRATEGY </span>
              <StratBadge strategy={e.strategy} />
            </div>
          )}
          {e.highRisk && (
            <div style={{ marginTop: 4, fontSize: 8, color: "var(--yellow)" }}>⚠ HIGH-RISK TOKEN</div>
          )}
          {opp && (
            <div style={{ marginTop: 8, fontSize: 8 }}>
              {[
                { l: "NET PROFIT",  v: `$${opp.netProfitUsd.toFixed(4)}`, c: opp.netProfitUsd > 0 ? "var(--green)" : "var(--red)" },
                { l: "FLASH LOAN",  v: `${fmtWei(opp.flashLoanAmount)} ${opp.tokenIn.symbol}` },
                { l: "GAS COST",    v: `${fmtWei(opp.gasCostEth)} ETH` },
                { l: "FLASH SRC",   v: opp.flashSource ?? "—" },
                { l: "AGE",         v: fmtAge(opp.detectedAt) },
              ].map(({ l, v, c }) => (
                <div key={l} style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid var(--border)", padding: "1.5px 0" }}>
                  <span style={{ color: "var(--muted)" }}>{l}</span>
                  <span className="tabnum" style={{ color: c ?? "var(--text)" }}>{v}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Expanded gate detail ───────────────────────────────────────────────────
function GateDetail({ e }: { e: FeedEntry }) {
  const rows: [string, string][] = [];
  if (e.gate === "GATE_A_STALE") {
    rows.push(["Age", `${e.ageMs}ms`], ["Max allowed", "6000ms"], ["DEX 1", e.dex1 ?? ""], ["DEX 2", e.dex2 ?? ""]);
  } else if (e.gate === "GATE_D_NO_FLASH") {
    rows.push(["Token", e.token ?? ""], ["Flash source", e.flashSource ?? ""], ["Max borrowable", `${e.maxBorrowable} ETH`], ["DEX 1", e.dex1 ?? ""], ["DEX 2", e.dex2 ?? ""]);
  } else if (e.gate === "GATE_C_HIGHRISK") {
    rows.push(["Pair", e.pair ?? ""], ["Spread", `${e.diffBps}bps`], ["Min required", `${e.minBps}bps`]);
  } else {
    rows.push(["Gate", e.gate ?? ""], ["Pair", e.pair ?? ""]);
  }
  return (
    <div style={{ padding: "5px 10px 5px 28px", background: "rgba(229,56,59,0.04)", borderBottom: "1px solid var(--border)", display: "flex", gap: 20 }}>
      {rows.map(([label, val]) => (
        <div key={label} style={{ fontSize: 8 }}>
          <span style={{ color: "var(--muted)" }}>{label}: </span>
          <span className="tabnum" style={{ color: "var(--text)" }}>{val}</span>
        </div>
      ))}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────
export function ScannerPanel({
  opportunities,
  logs,
  health,
  onExecute,
}: {
  opportunities: ArbitrageOpportunity[];
  logs: LogEntry[];
  health: SystemHealth | null;
  onExecute: (id: string) => void;
}) {
  const [executing,    setExecuting]    = useState<string | null>(null);
  const [expandedKey,  setExpandedKey]  = useState<string | null>(null);
  const [rightTab,     setRightTab]     = useState<"exec" | "all">("exec");
  const [filterKinds,  setFilterKinds]  = useState<Set<EntryKind>>(
    new Set(["pool_tick", "spread_check", "gate_fail", "sim_start", "tri_scan", "decision"])
  );
  const feedRef = useRef<HTMLDivElement>(null);

  // Parse all feed entries from logs (newest first)
  const feedEntries = useMemo<FeedEntry[]>(() => {
    const out: FeedEntry[] = [];
    for (let i = 0; i < logs.length; i++) {
      const e = parseEntry(logs[i], i);
      if (e) out.push(e);
    }
    return out.reverse();
  }, [logs]);

  // Filtered display entries
  const displayEntries = useMemo(
    () => feedEntries.filter(e => filterKinds.has(e.kind)),
    [feedEntries, filterKinds]
  );

  // Stats derived from feed
  const stats = useMemo(() => {
    const now = Date.now();
    const recent60 = feedEntries.filter(e => now - e.ts < 60_000);
    const ticks    = feedEntries.filter(e => e.kind === "pool_tick");
    const spreads  = feedEntries.filter(e => e.kind === "spread_check");
    const sims     = feedEntries.filter(e => e.kind === "sim_start" || e.kind === "tri_scan");
    const decisions = feedEntries.filter(e => e.kind === "decision");
    const execd     = decisions.filter(e => e.exec);
    const gateFails = feedEntries.filter(e => e.kind === "gate_fail");

    const gateCounts: Record<string, number> = {};
    for (const e of feedEntries) {
      if (e.kind === "gate_fail" && e.gate) {
        gateCounts[e.gate] = (gateCounts[e.gate] ?? 0) + 1;
      }
      if (e.kind === "decision" && !e.exec && e.reason) {
        const k = Object.keys(GATE_SHORT).find(g => (e.reason ?? "").startsWith(g)) ?? "OTHER";
        gateCounts[k] = (gateCounts[k] ?? 0) + 1;
      }
    }

    const uniquePairs = new Set(spreads.map(e => e.pair ?? "").filter(Boolean));
    const uniquePools = new Set(ticks.map(e => e.poolAddr ?? "").filter(Boolean));

    const strategyCounts: Record<string, number> = { stablecoin_imbalance: 0, bnb_base_pair: 0, triangular: 0 };
    for (const o of opportunities) {
      if (o.strategy) strategyCounts[o.strategy] = (strategyCounts[o.strategy] ?? 0) + 1;
    }

    return {
      scanRate:        recent60.length,
      totalTicks:      ticks.length,
      totalSpreads:    spreads.length,
      spreadsPassed:   spreads.filter(e => e.passed).length,
      totalSims:       sims.length,
      totalDecisions:  decisions.length,
      totalExec:       execd.length,
      passRate:        decisions.length > 0 ? (execd.length / decisions.length * 100) : 0,
      gateCounts,
      uniquePairs:     uniquePairs.size,
      uniquePools:     uniquePools.size,
      gateFails:       gateFails.length,
      strategyCounts,
    };
  }, [feedEntries, opportunities]);

  const execOpps = opportunities.filter(o => o.score.shouldExecute);
  const maxGate  = Math.max(...Object.values(stats.gateCounts), 1);


  async function exec(id: string) {
    setExecuting(id);
    try { await onExecute(id); } finally { setExecuting(null); }
  }

  function toggleKind(k: EntryKind) {
    setFilterKinds(prev => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  }

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="bb-panel" style={{ display: "flex", flexDirection: "column" }}>

      {/* ── Header ──────────────────────────────────────────────────────── */}
      <div className="bb-panel-header" style={{ flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div className="dot dot-orange dot-pulse" />
          <span className="bb-label" style={{ color: "var(--orange)" }}>ARBITRAGE SCANNER</span>
        </div>
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          {[
            { label: "POOLS",    val: String(stats.uniquePools),                            clr: "" },
            { label: "PAIRS",    val: String(stats.uniquePairs),                            clr: "" },
            { label: "SPREADS",  val: `${stats.spreadsPassed}/${stats.totalSpreads}`,       clr: stats.spreadsPassed > 0 ? "c-yellow" : "" },
            { label: "SIMS",     val: String(stats.totalSims),                              clr: stats.totalSims > 0 ? "c-blue" : "" },
            { label: "SCORED",   val: String(stats.totalDecisions),                         clr: "" },
            { label: "EXEC",     val: String(stats.totalExec),                              clr: stats.totalExec > 0 ? "c-green" : "" },
            { label: "OPS/5m",   val: String(health?.opportunitiesDetectedLast5Min ?? 0),  clr: "c-orange" },
            { label: "RATE",     val: `${stats.scanRate}/min`,                              clr: "" },
            { label: "ERRORS",   val: String(health?.errorsLast5Min ?? 0),                 clr: health?.errorsLast5Min ? "c-red" : "c-muted" },
          ].map(({ label, val, clr }) => (
            <div key={label}>
              <span className="bb-label">{label} </span>
              <span className={`tabnum bb-value-sm ${clr}`}>{val}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Body ─────────────────────────────────────────────────────────── */}
      <div style={{ display: "grid", gridTemplateColumns: "192px 1fr 268px", height: 500, overflow: "hidden" }}>

        {/* ── LEFT: Stats ──────────────────────────────────────────────── */}
        <div style={{ borderRight: "1px solid var(--border)", overflowY: "auto", padding: "8px 10px", display: "flex", flexDirection: "column", gap: 10 }}>

          {/* Pipeline funnel */}
          <section>
            <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 5 }}>SCAN PIPELINE</div>
            {[
              { label: "POOL TICKS",    val: stats.totalTicks,                       clr: "var(--text)",                     bar: 1 },
              { label: "SPREAD CHECKS", val: stats.totalSpreads,                     clr: "var(--text)",                     bar: stats.totalTicks > 0 ? stats.totalSpreads / stats.totalTicks : 0 },
              { label: "  PASS ≥30bps", val: stats.spreadsPassed,                   clr: "var(--yellow)",                   bar: stats.totalSpreads > 0 ? stats.spreadsPassed / stats.totalSpreads : 0 },
              { label: "SIMULATIONS",   val: stats.totalSims,                        clr: "#00d4ff",                         bar: stats.spreadsPassed > 0 ? stats.totalSims / stats.spreadsPassed : 0 },
              { label: "SCORED",        val: stats.totalDecisions,                   clr: "var(--text)",                     bar: stats.totalSims > 0 ? stats.totalDecisions / stats.totalSims : 0 },
              { label: "  EXECUTABLE",  val: stats.totalExec,                        clr: "var(--green)",                    bar: stats.totalDecisions > 0 ? stats.totalExec / stats.totalDecisions : 0 },
            ].map(({ label, val, clr, bar }) => (
              <div key={label} style={{ marginBottom: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 1 }}>
                  <span style={{ fontSize: 8, color: "var(--muted)", fontFamily: "monospace" }}>{label}</span>
                  <span className="tabnum" style={{ fontSize: 9, color: clr }}>{val}</span>
                </div>
                <div style={{ height: 3, background: "var(--border)", borderRadius: 2 }}>
                  <div style={{ width: `${Math.min(1, bar) * 100}%`, height: "100%", background: clr, borderRadius: 2, transition: "width 0.4s" }} />
                </div>
              </div>
            ))}
          </section>

          {/* Live health */}
          <section>
            <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 5 }}>LIVE HEALTH</div>
            {[
              { label: "WS",        val: health?.wsConnected    ? "LIVE"   : "DOWN",  clr: health?.wsConnected    ? "var(--green)" : "var(--red)" },
              { label: "MEMPOOL",   val: health?.mempoolActive  ? "ACTIVE" : "IDLE",  clr: health?.mempoolActive  ? "var(--green)" : "var(--muted)" },
              { label: "TRADES/5m", val: String(health?.tradesExecutedLast5Min ?? 0), clr: "var(--green)" },
              { label: "ERRORS/5m", val: String(health?.errorsLast5Min ?? 0),         clr: health?.errorsLast5Min ? "var(--red)" : "var(--muted)" },
            ].map(({ label, val, clr }) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "2px 0", borderBottom: "1px solid var(--border)" }}>
                <span className="bb-label" style={{ fontSize: 8 }}>{label}</span>
                <span className="tabnum" style={{ fontSize: 10, color: clr }}>{val}</span>
              </div>
            ))}
          </section>

          {/* Gate failures */}
          <section>
            <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 5 }}>REJECTIONS</div>
            {Object.entries(stats.gateCounts).length === 0
              ? <span style={{ fontSize: 9, color: "var(--muted)" }}>None yet</span>
              : Object.entries(stats.gateCounts)
                  .sort(([, a], [, b]) => b - a)
                  .map(([gate, count]) => {
                    const label = GATE_SHORT[gate] ?? gate.slice(0, 10);
                    const color = GATE_COLOR_MAP[gate] ?? "var(--muted)";
                    const pct   = Math.round((count / maxGate) * 100);
                    return (
                      <div key={gate} style={{ marginBottom: 4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 1 }}>
                          <span style={{ fontSize: 8, color, fontFamily: "monospace" }}>{label}</span>
                          <span className="tabnum" style={{ fontSize: 9, color: "var(--muted)" }}>{count}</span>
                        </div>
                        <div style={{ height: 3, background: "var(--border)", borderRadius: 2 }}>
                          <div style={{ width: `${pct}%`, height: "100%", background: color, borderRadius: 2 }} />
                        </div>
                      </div>
                    );
                  })
            }
          </section>

          {/* Strategy mix */}
          <section>
            <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 5 }}>STRATEGY MIX</div>
            {(["stablecoin_imbalance", "bnb_base_pair", "triangular"] as const).map(strat => {
              const abbr  = STG_ABBR[strat];
              const color = STG_COLOR[abbr];
              const count = stats.strategyCounts[strat] ?? 0;
              const total = opportunities.length || 1;
              const pct   = Math.round((count / total) * 100);
              return (
                <div key={strat} style={{ marginBottom: 4 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 1 }}>
                    <span style={{ fontSize: 9, color, fontFamily: "monospace", fontWeight: 700 }}>{abbr}</span>
                    <span style={{ fontSize: 9, color: "var(--muted)" }} className="tabnum">{count} · {pct}%</span>
                  </div>
                  <div style={{ height: 3, background: "var(--border)", borderRadius: 2 }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: color, borderRadius: 2, transition: "width 0.4s" }} />
                  </div>
                </div>
              );
            })}
          </section>

          {/* RPC latencies */}
          {health && Object.keys(health.rpcLatencies).length > 0 && (
            <section>
              <div className="bb-label" style={{ color: "var(--orange)", marginBottom: 5 }}>RPC LATENCY</div>
              {Object.entries(health.rpcLatencies).slice(0, 4).map(([key, ms]) => {
                const short = key.replace(/^chain\d+:https?:\/\//, "").slice(0, 18);
                const clr   = ms < 80 ? "var(--green)" : ms < 200 ? "var(--yellow)" : "var(--red)";
                return (
                  <div key={key} style={{ display: "flex", justifyContent: "space-between", padding: "1.5px 0", borderBottom: "1px solid var(--border)" }}>
                    <span style={{ fontSize: 7, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 100 }}>{short}</span>
                    <span className="tabnum" style={{ fontSize: 9, color: clr }}>{ms}ms</span>
                  </div>
                );
              })}
            </section>
          )}
        </div>

        {/* ── CENTER: Unified timeline feed ─────────────────────────────── */}
        <div style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>

          {/* Feed toolbar */}
          <div style={{ padding: "4px 8px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className="bb-label" style={{ color: "var(--orange)", marginRight: 4 }}>FEED</span>
            {(
              [
                { kind: "pool_tick"    as EntryKind, label: "TICKS",  color: "var(--muted)" },
                { kind: "spread_check" as EntryKind, label: "SPREAD", color: "var(--yellow)" },
                { kind: "gate_fail"    as EntryKind, label: "GATES",  color: "var(--red)" },
                { kind: "sim_start"    as EntryKind, label: "SIM",    color: "#00d4ff" },
                { kind: "tri_scan"     as EntryKind, label: "TRI",    color: "#a855f7" },
                { kind: "decision"     as EntryKind, label: "SCORED", color: "var(--green)" },
              ]
            ).map(({ kind, label, color }) => {
              const active = filterKinds.has(kind);
              return (
                <button
                  key={kind}
                  onClick={() => toggleKind(kind)}
                  style={{
                    fontSize: 8, padding: "1px 6px", fontFamily: "monospace", fontWeight: 700,
                    background: active ? `${color}22` : "transparent",
                    border: `1px solid ${active ? color : "var(--border)"}`,
                    color: active ? color : "var(--muted)",
                    cursor: "pointer", borderRadius: 2, letterSpacing: "0.04em",
                  }}
                >
                  {label}
                </button>
              );
            })}
            <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ fontSize: 9, color: "var(--muted)" }}>{displayEntries.length} events</span>
            </div>
          </div>

          {/* Scrollable feed */}
          <div ref={feedRef} style={{ overflowY: "auto", flex: 1 }}>
            {displayEntries.length === 0 ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--muted)", fontSize: 10 }}>
                ⟳ Waiting for scan activity…<br />
                <span style={{ fontSize: 9 }}>Enable toggle buttons above · Bot must be running</span>
              </div>
            ) : displayEntries.map(e => {
              const { borderColor, bg, opacity } = rowStyle(e);
              const { icon, color: iconColor }   = kindIcon(e);
              const { main, detail, detailColor } = rowContent(e);
              const isExpanded = expandedKey === e.key;
              const canExpand  = e.kind === "decision" || e.kind === "gate_fail";

              return (
                <div key={e.key}>
                  {/* Main row */}
                  <div
                    onClick={() => canExpand && setExpandedKey(isExpanded ? null : e.key)}
                    style={{
                      display: "flex", alignItems: "center", gap: 6,
                      padding: "0 6px", minHeight: 22,
                      borderLeft: `2px solid ${borderColor}`,
                      background: isExpanded ? "rgba(245,106,0,0.06)" : bg,
                      opacity,
                      cursor: canExpand ? "pointer" : "default",
                    }}
                  >
                    {/* Icon */}
                    <span style={{ fontSize: 10, color: iconColor, width: 14, textAlign: "center", flexShrink: 0 }}>
                      {isExpanded ? "▼" : icon}
                    </span>

                    {/* Chain badge */}
                    <ChainBadge chainId={e.chain} />

                    {/* Main label */}
                    <span style={{
                      fontSize: 9, color: "var(--text)", flex: 1,
                      overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      fontFamily: "monospace",
                    }} title={main}>
                      {main}
                    </span>

                    {/* Score bars (decision only) */}
                    {e.kind === "decision" && (
                      <ScoreBars P={e.P} L={e.L} S={e.S} G={e.G} />
                    )}

                    {/* Detail */}
                    <span style={{
                      fontSize: 8, color: detailColor, flexShrink: 0,
                      fontFamily: "monospace", maxWidth: 180,
                      overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                    }} title={detail}>
                      {detail}
                    </span>

                    {/* Age */}
                    <span className="tabnum" style={{ fontSize: 8, color: "var(--muted)", flexShrink: 0, minWidth: 34, textAlign: "right" }}>
                      {fmtAge(e.ts)}
                    </span>
                  </div>

                  {/* Expanded detail */}
                  {isExpanded && e.kind === "decision" && (
                    <DecisionDetail
                      e={e}
                      opp={opportunities.find(o => {
                        const r = o.path.map(s => `${s.tokenIn.symbol}>${s.tokenOut.symbol}@${s.dex}`).join(" ");
                        return r === e.route;
                      })}
                    />
                  )}
                  {isExpanded && e.kind === "gate_fail" && (
                    <GateDetail e={e} />
                  )}
                </div>
              );
            })}
          </div>

          {/* Footer summary */}
          <div style={{ borderTop: "1px solid var(--border)", padding: "3px 8px", display: "flex", gap: 12, flexShrink: 0, background: "var(--surface2)", flexWrap: "wrap" }}>
            {[
              { label: "TICKS",   val: String(stats.totalTicks),    clr: "" },
              { label: "SPREADS", val: `${stats.spreadsPassed}↗/${stats.totalSpreads}`, clr: "c-yellow" },
              { label: "SIMS",    val: String(stats.totalSims),     clr: "c-blue" },
              { label: "SCORED",  val: String(stats.totalDecisions), clr: "" },
              { label: "EXEC",    val: String(stats.totalExec),     clr: stats.totalExec > 0 ? "c-green" : "" },
              { label: "GATES✗",  val: String(stats.gateFails),     clr: stats.gateFails > 0 ? "c-red" : "" },
              { label: "PASS%",   val: stats.passRate.toFixed(1) + "%", clr: stats.passRate > 10 ? "c-green" : "" },
            ].map(({ label, val, clr }) => (
              <div key={label}>
                <span className="bb-label">{label} </span>
                <span className={`tabnum bb-value-sm ${clr}`}>{val}</span>
              </div>
            ))}
          </div>
        </div>

        {/* ── RIGHT: Opportunities ─────────────────────────────────────── */}
        <div style={{ borderLeft: "1px solid var(--border)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {/* Tabs */}
          <div style={{ display: "flex", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
            {([
              { key: "exec" as const, label: `READY (${execOpps.length})`,        activeClr: "var(--green)" },
              { key: "all"  as const, label: `ALL (${opportunities.length})`,     activeClr: "var(--orange)" },
            ]).map(tab => (
              <button key={tab.key} onClick={() => setRightTab(tab.key)} style={{
                flex: 1, background: "none", border: "none", cursor: "pointer",
                fontSize: 9, fontFamily: "monospace", fontWeight: 700, padding: "5px 0",
                color: rightTab === tab.key ? tab.activeClr : "var(--muted)",
                borderBottom: rightTab === tab.key ? `2px solid ${tab.activeClr}` : "2px solid transparent",
                letterSpacing: "0.05em",
              }}>
                {tab.label}
              </button>
            ))}
          </div>

          {/* EXEC tab */}
          {rightTab === "exec" && (
            <div style={{ overflowY: "auto", flex: 1, padding: "6px 8px" }}>
              {execOpps.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 10 }}>
                  <div style={{ fontSize: 20, marginBottom: 6 }}>⟳</div>
                  No executable opportunities yet<br />
                  <span style={{ fontSize: 9 }}>Spreads are below threshold or<br />profit doesn't cover gas × multiplier</span>
                </div>
              ) : execOpps.map(opp => {
                const route  = opp.path.map(s => s.tokenIn.symbol).join("→") + "→" + (opp.path.at(-1)?.tokenOut.symbol ?? "?");
                const dexes  = [...new Set(opp.path.map(s => s.dex))].join(" · ");
                const conf   = opp.score.confidenceScore;
                const isExec = executing === opp.id;
                const key    = `opp:${opp.id}`;
                const isExp  = expandedKey === key;
                return (
                  <div key={opp.id} onClick={() => setExpandedKey(isExp ? null : key)}
                    style={{
                      background: isExp ? "rgba(39,174,96,0.08)" : "rgba(255,255,255,0.02)",
                      border: `1px solid ${isExp ? "var(--green)" : "var(--border)"}`,
                      borderRadius: 4, padding: "7px 9px", marginBottom: 5, cursor: "pointer",
                    }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                      <div style={{ display: "flex", gap: 5, alignItems: "center", minWidth: 0 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{route}</span>
                        {opp.strategy && <StratBadge strategy={opp.strategy} />}
                      </div>
                      <ChainBadge chainId={opp.chainId} />
                    </div>
                    <div className="tabnum" style={{ fontSize: 16, fontWeight: 700, color: "var(--green)", marginBottom: 4 }}>
                      +${opp.netProfitUsd.toFixed(4)}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                      <span className="bb-label" style={{ fontSize: 7 }}>CONF</span>
                      <div style={{ flex: 1, height: 3, background: "var(--border)", borderRadius: 2 }}>
                        <div style={{ width: `${conf * 100}%`, height: "100%", background: scoreColor(conf), borderRadius: 2 }} />
                      </div>
                      <span className="tabnum" style={{ fontSize: 9, color: scoreColor(conf) }}>{(conf * 100).toFixed(0)}%</span>
                    </div>
                    <div style={{ display: "flex", gap: 8, marginBottom: 3, fontSize: 8, color: "var(--muted)" }}>
                      <span>LOAN: {fmtWei(opp.flashLoanAmount)} {opp.tokenIn.symbol}</span>
                      {opp.estimatedGasUsd != null && <span>GAS: ${opp.estimatedGasUsd.toFixed(3)}</span>}
                    </div>
                    <div style={{ fontSize: 8, color: "var(--muted)", marginBottom: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{dexes}</div>
                    {opp.flashSource && (
                      <div style={{ fontSize: 8, marginBottom: 4 }}>
                        <span style={{ color: "var(--muted)" }}>FLASH: </span>
                        <span style={{ color: "var(--blue)" }}>{opp.flashSource}</span>
                        {opp.flashFeeBps != null && <span style={{ color: "var(--muted)" }}> ({(opp.flashFeeBps / 100).toFixed(2)}%)</span>}
                      </div>
                    )}
                    {isExp && (
                      <div style={{ marginTop: 6, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
                        {opp.path.map((step, i) => (
                          <div key={i} style={{ borderLeft: "2px solid var(--border)", paddingLeft: 5, marginBottom: 3, fontSize: 8 }}>
                            <span style={{ color: "var(--orange)", fontWeight: 700 }}>{step.tokenIn.symbol}</span>
                            <span style={{ color: "var(--muted)" }}> → </span>
                            <span style={{ color: "var(--green)", fontWeight: 700 }}>{step.tokenOut.symbol}</span>
                            <span style={{ color: "var(--muted)", fontSize: 7 }}> @{step.dex}</span>
                            <span style={{ marginLeft: 8, fontSize: 7, color: step.priceImpact > 0.005 ? "var(--red)" : "var(--muted)" }}>
                              {(step.priceImpact * 100).toFixed(4)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <button className="bb-btn bb-btn-green"
                      onClick={ev => { ev.stopPropagation(); exec(opp.id); }}
                      disabled={isExec}
                      style={{ width: "100%", padding: "5px 0", fontSize: 10, fontWeight: 700, marginTop: 6 }}>
                      {isExec ? "⏳ EXECUTING…" : "⚡ EXECUTE TRADE"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* ALL tab */}
          {rightTab === "all" && (
            <div style={{ overflowY: "auto", flex: 1 }}>
              {opportunities.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 10 }}>
                  <div style={{ fontSize: 20, marginBottom: 6 }}>⟳</div>
                  No opportunities detected yet<br />
                  <span style={{ fontSize: 9 }}>Scanner is running — check the feed for activity</span>
                </div>
              ) : [...opportunities].sort((a, b) => b.netProfitUsd - a.netProfitUsd).map(opp => {
                const route = opp.path.map(s => s.tokenIn.symbol).join("→") + "→" + (opp.path.at(-1)?.tokenOut.symbol ?? "?");
                const conf  = opp.score.confidenceScore;
                const key   = `all:${opp.id}`;
                const isExp = expandedKey === key;
                const isExec = executing === opp.id;
                return (
                  <div key={opp.id} onClick={() => setExpandedKey(isExp ? null : key)}
                    style={{
                      padding: "5px 8px", cursor: "pointer",
                      borderBottom: "1px solid var(--border)",
                      borderLeft: `2px solid ${opp.score.shouldExecute ? "var(--green)" : opp.score.rejectReason ? "var(--red)" : "transparent"}`,
                      background: isExp ? "rgba(245,106,0,0.04)" : undefined,
                    }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                      <div style={{ display: "flex", gap: 4, alignItems: "center", minWidth: 0 }}>
                        <ChainBadge chainId={opp.chainId} />
                        <span style={{ fontSize: 9, fontWeight: 700, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 115 }}>
                          {route}
                        </span>
                        {opp.strategy && <StratBadge strategy={opp.strategy} />}
                      </div>
                      <span className="tabnum" style={{ fontSize: 11, fontWeight: 700, color: opp.netProfitUsd > 0 ? "var(--green)" : "var(--red)", flexShrink: 0 }}>
                        {opp.netProfitUsd >= 0 ? "+" : ""}${Math.abs(opp.netProfitUsd).toFixed(3)}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="tabnum" style={{ fontSize: 8, color: scoreColor(conf) }}>{(conf * 100).toFixed(0)}%</span>
                      <MiniBar value={conf} width={55} />
                      <span className="tabnum" style={{ fontSize: 8, color: scoreColor(opp.score.overall) }}>{opp.score.overall.toFixed(3)}</span>
                      <span className="tabnum" style={{ marginLeft: "auto", fontSize: 8, color: "var(--muted)" }}>{fmtAge(opp.detectedAt)}</span>
                    </div>
                    {opp.score.rejectReason && !opp.score.shouldExecute && (
                      <div style={{ fontSize: 7, color: "var(--red)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        ✗ {opp.score.rejectReason}
                      </div>
                    )}
                    {isExp && (
                      <div style={{ marginTop: 5, borderTop: "1px solid var(--border)", paddingTop: 5 }}>
                        {opp.path.map((step, i) => (
                          <div key={i} style={{ borderLeft: "2px solid var(--border)", paddingLeft: 4, marginBottom: 2, fontSize: 8 }}>
                            <span style={{ color: "var(--orange)" }}>{step.tokenIn.symbol}</span>
                            <span style={{ color: "var(--muted)" }}>→</span>
                            <span style={{ color: "var(--green)" }}>{step.tokenOut.symbol}</span>
                            <span style={{ color: "var(--muted)", fontSize: 7 }}> @{step.dex}</span>
                            <span style={{ marginLeft: 6, fontSize: 7, color: step.priceImpact > 0.005 ? "var(--red)" : "var(--muted)" }}>
                              {(step.priceImpact * 100).toFixed(4)}%
                            </span>
                          </div>
                        ))}
                        {[
                          { l: "LOAN",  v: `${fmtWei(opp.flashLoanAmount)} ${opp.tokenIn.symbol}` },
                          { l: "GAS",   v: `${fmtWei(opp.gasCostEth)} ETH` },
                          { l: "FLASH", v: opp.flashSource ?? "—" },
                        ].map(({ l, v }) => (
                          <div key={l} style={{ fontSize: 8, display: "flex", gap: 4, marginTop: 2 }}>
                            <span style={{ color: "var(--muted)" }}>{l}:</span>
                            <span className="tabnum">{v}</span>
                          </div>
                        ))}
                        {opp.score.shouldExecute && (
                          <button className="bb-btn bb-btn-green"
                            onClick={ev => { ev.stopPropagation(); exec(opp.id); }}
                            disabled={isExec}
                            style={{ width: "100%", padding: "4px 0", fontSize: 9, fontWeight: 700, marginTop: 5 }}>
                            {isExec ? "⏳…" : "⚡ EXECUTE"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
