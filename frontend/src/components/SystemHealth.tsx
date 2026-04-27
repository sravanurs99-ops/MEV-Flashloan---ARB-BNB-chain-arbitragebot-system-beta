"use client";
import { SystemHealth as HealthData } from "../lib/api";

export function SystemHealthPanel({ health }: { health: HealthData | null }) {
  const lats = health?.rpcLatencies ?? {};
  const avgLat = Object.values(lats).length > 0
    ? Object.values(lats).reduce((a, b) => a + b, 0) / Object.values(lats).length : 0;

  const uptimeSec = health?.uptime ? Math.floor(health.uptime / 1000) : 0;
  const h = Math.floor(uptimeSec / 3600);
  const m = Math.floor((uptimeSec % 3600) / 60);
  const s = uptimeSec % 60;
  const uptimeStr = `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;

  const indicators = [
    { label: "UPTIME",       val: uptimeStr,                   color: "c-orange",  big: true },
    { label: "RPC AVG",      val: `${avgLat.toFixed(0)}ms`,   color: avgLat < 100 ? "c-green" : avgLat < 300 ? "c-yellow" : "c-red" },
    { label: "ERRORS/5m",   val: String(health?.errorsLast5Min ?? 0), color: (health?.errorsLast5Min ?? 0) === 0 ? "c-green" : "c-red" },
    { label: "OPPS/5m",     val: String(health?.opportunitiesDetectedLast5Min ?? 0), color: "c-yellow" },
    { label: "TRADES/5m",   val: String(health?.tradesExecutedLast5Min ?? 0), color: "c-orange" },
    { label: "WS",           val: health?.wsConnected ? "LIVE" : "DOWN", color: health?.wsConnected ? "c-green" : "c-red" },
    { label: "MEMPOOL",      val: health?.mempoolActive ? "ACTIVE" : "IDLE", color: health?.mempoolActive ? "c-green" : "c-muted" },
    { label: "BLOCK#",       val: health?.lastBlockProcessed ? String(health.lastBlockProcessed) : "--", color: "c-muted" },
  ];

  return (
    <div className="bb-panel" style={{ height: "100%" }}>
      <div className="bb-panel-header">
        <span className="bb-label c-orange">SYSTEM</span>
        <div className={`dot ${health?.wsConnected ? "dot-green dot-pulse" : "dot-red"}`} />
      </div>

      {/* KPI grid */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderTop: "1px solid var(--border)", borderLeft: "1px solid var(--border)" }}>
        {indicators.map(ind => (
          <div key={ind.label} className="bb-stat">
            <div className="bb-label">{ind.label}</div>
            <div className={`tabnum ${ind.color} ${ind.big ? "bb-value" : "bb-value-sm"}`}>{ind.val}</div>
          </div>
        ))}
      </div>

      {/* RPC latencies */}
      {Object.keys(lats).length > 0 && (
        <div style={{ padding: "6px 10px", borderTop: "1px solid var(--border)" }}>
          <div className="bb-label" style={{ marginBottom: 4 }}>RPC ENDPOINTS</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {Object.entries(lats).map(([url, ms]) => {
              const short = url.replace("https://", "").replace("wss://", "").slice(0, 28);
              const c = ms < 100 ? "var(--green)" : ms < 300 ? "var(--yellow)" : "var(--red)";
              return (
                <div key={url} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <span style={{ fontSize: 9, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{short}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <div className="bb-bar" style={{ width: 32 }}>
                      <div className="bb-bar-fill" style={{ width: `${Math.min(100, ms / 5)}%`, background: c }} />
                    </div>
                    <span className="tabnum" style={{ fontSize: 9, color: c, minWidth: 32, textAlign: "right" }}>{ms.toFixed(0)}ms</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
