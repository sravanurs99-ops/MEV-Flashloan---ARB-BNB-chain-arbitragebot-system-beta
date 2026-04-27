"use client";
import { WSStatus } from "../hooks/useWebSocket";
import { BotStatus } from "../lib/api";
import { useState, useEffect } from "react";

export function Header({ wsStatus, botStatus }: { wsStatus: WSStatus; botStatus: BotStatus | null }) {
  const [time, setTime] = useState("");
  useEffect(() => {
    const tick = () => setTime(new Date().toISOString().slice(11, 19));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const ws = wsStatus === "connected";
  const running = botStatus?.running ?? false;
  const uptimeSec = botStatus?.uptime ? Math.floor(botStatus.uptime / 1000) : 0;
  const uptimeStr = uptimeSec > 0
    ? `${Math.floor(uptimeSec/3600)}h${Math.floor((uptimeSec%3600)/60)}m`
    : "--";

  const chainMap: Record<number, string> = { 1: "ETH", 42161: "ARB", 56: "BSC" };
  // derive active chains from flashbotsChains presence or fall back to a live status field
  const chainLabel = botStatus
    ? (botStatus as any).activeChains
      ? ((botStatus as any).activeChains as number[]).map(c => chainMap[c] ?? c).join("+")
      : "SCANNING"
    : "--";

  const kpis = [
    { label: "Status",  val: running ? "LIVE" : "HALTED", color: running ? "c-green" : "c-red" },
    { label: "Uptime",  val: uptimeStr, color: "c-text" },
    { label: "Chains",  val: chainLabel, color: "c-orange" },
    { label: "Trades",  val: String(botStatus?.activeTrades ?? 0), color: "c-text" },
    { label: "Flashbots", val: (botStatus?.flashbotsChains?.length ?? 0) > 0 ? "ON" : "OFF",
      color: (botStatus?.flashbotsChains?.length ?? 0) > 0 ? "c-green" : "c-muted" },
  ];

  return (
    <header style={{ background: "#0a0a0a", borderBottom: "1px solid #1e1e1e", position: "sticky", top: 0, zIndex: 100 }}>
      {/* Top bar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 12px", borderBottom: "1px solid #181818" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ background: "#f56a00", color: "#000", fontWeight: 700, fontSize: 11, padding: "2px 7px", letterSpacing: "0.08em" }}>
            MEV
          </div>
          <span style={{ fontSize: 10, color: "#555", letterSpacing: "0.15em" }}>ARBITRAGE TERMINAL</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          {kpis.map(k => (
            <div key={k.label} style={{ textAlign: "center" }}>
              <div className="bb-label">{k.label}</div>
              <div className={`bb-value-sm tabnum ${k.color}`}>{k.val}</div>
            </div>
          ))}

          <div style={{ display: "flex", alignItems: "center", gap: 5, paddingLeft: 12, borderLeft: "1px solid #222" }}>
            <div className={`dot ${ws ? "dot-green dot-pulse" : "dot-red"}`} />
            <span style={{ fontSize: 9, color: ws ? "var(--green)" : "var(--red)", fontWeight: 600, letterSpacing: "0.1em" }}>
              {ws ? "WS:LIVE" : "WS:OFF"}
            </span>
          </div>

          <div className="c-muted tabnum" style={{ fontSize: 10 }}>{time} UTC</div>
        </div>
      </div>
    </header>
  );
}
