"use client";
import { useRef, useEffect, useState } from "react";
import { LogEntry } from "../lib/api";

const LVL: Record<string, { color: string; bg?: string }> = {
  debug: { color: "var(--muted)" },
  info:  { color: "#5590d9" },
  warn:  { color: "var(--yellow)", bg: "rgba(255,214,0,0.03)" },
  error: { color: "var(--red)",    bg: "rgba(229,56,59,0.06)" },
};

export function LiveLogs({ logs, maxVisible = 200 }: { logs: LogEntry[]; maxVisible?: number }) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    if (autoScroll && bottomRef.current) bottomRef.current.scrollIntoView({ behavior: "smooth" });
  }, [logs, autoScroll]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 50);
  };

  const filtered = logs.slice(-maxVisible).filter(l => filter === "all" || l.level === filter);

  return (
    <div className="bb-panel">
      <div className="bb-panel-header">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="bb-label c-orange">SYSTEM LOG</span>
          <div className="dot dot-green dot-pulse" />
          <span style={{ fontSize: 9, color: "var(--muted)" }}>{filtered.length} entries</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {["all","info","warn","error"].map(l => (
            <button key={l} className={`bb-btn ${filter === l ? "bb-btn-orange" : ""}`} style={{ padding: "2px 7px" }} onClick={() => setFilter(l)}>
              {l.toUpperCase()}
            </button>
          ))}
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 9, color: "var(--muted)", cursor: "pointer" }}>
            <input type="checkbox" checked={autoScroll} onChange={e => setAutoScroll(e.target.checked)} style={{ width: 10, height: 10 }} />
            AUTO
          </label>
        </div>
      </div>

      <div ref={containerRef} onScroll={handleScroll}
        style={{ overflowY: "auto", height: 180, fontFamily: "monospace", fontSize: 10, lineHeight: 1.5 }}>
        {filtered.map((log, i) => {
          const s = LVL[log.level] ?? LVL.info;
          return (
            <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "1px 10px", background: s.bg }}>
              <span className="tabnum" style={{ fontSize: 9, color: "var(--muted)", flexShrink: 0 }}>
                {new Date(log.timestamp).toISOString().slice(11, 23)}
              </span>
              <span style={{ fontSize: 9, fontWeight: 700, color: s.color, width: 36, flexShrink: 0, letterSpacing: "0.06em" }}>
                {log.level.toUpperCase()}
              </span>
              <span style={{ fontSize: 9, color: "var(--muted)", width: 80, flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                [{log.source}]
              </span>
              <span style={{ color: "var(--text)", flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {log.message}
                {log.data !== undefined && (
                  <span style={{ color: "var(--muted)", marginLeft: 6 }}>
                    {typeof log.data === "object" ? JSON.stringify(log.data).slice(0, 80) : String(log.data)}
                  </span>
                )}
              </span>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
