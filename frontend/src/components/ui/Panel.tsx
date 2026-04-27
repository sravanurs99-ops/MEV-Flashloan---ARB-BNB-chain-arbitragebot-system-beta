"use client";
import { ReactNode } from "react";
import clsx from "clsx";

interface PanelProps {
  title?: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
  accent?: "cyan" | "green" | "red" | "yellow" | "purple";
  noPad?: boolean;
  live?: boolean;
}

const accentColors = {
  cyan:   "border-l-[var(--cyber-accent)]",
  green:  "border-l-[var(--cyber-green)]",
  red:    "border-l-[var(--cyber-red)]",
  yellow: "border-l-[var(--cyber-yellow)]",
  purple: "border-l-[var(--cyber-purple)]",
};

const accentText = {
  cyan:   "text-[var(--cyber-accent)]",
  green:  "text-[var(--cyber-green)]",
  red:    "text-[var(--cyber-red)]",
  yellow: "text-[var(--cyber-yellow)]",
  purple: "text-[var(--cyber-purple)]",
};

export function Panel({ title, subtitle, children, className, accent = "cyan", noPad = false, live = false }: PanelProps) {
  return (
    <div className={clsx(
      "glass rounded border-l-2 flex flex-col",
      accentColors[accent],
      className
    )}>
      {title && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--cyber-border)]">
          <div>
            <div className="flex items-center gap-2">
              {live && (
                <span className="status-dot active" />
              )}
              <span className={clsx("text-xs font-bold uppercase tracking-widest", accentText[accent])}>
                {title}
              </span>
            </div>
            {subtitle && (
              <div className="text-xs text-slate-500 mt-0.5">{subtitle}</div>
            )}
          </div>
        </div>
      )}
      <div className={clsx("flex-1", !noPad && "p-4")}>
        {children}
      </div>
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  trend,
  accent = "cyan",
}: {
  label: string;
  value: string | number;
  sub?: string;
  trend?: "up" | "down" | "neutral";
  accent?: "cyan" | "green" | "red" | "yellow" | "purple";
}) {
  const trendColor = trend === "up" ? "text-[var(--cyber-green)]" : trend === "down" ? "text-[var(--cyber-red)]" : "text-slate-400";

  return (
    <div className="glass rounded border border-[var(--cyber-border)] p-3 hover:border-[rgba(0,212,255,0.3)] transition-all">
      <div className="text-[10px] text-slate-500 uppercase tracking-widest mb-1">{label}</div>
      <div className={clsx("text-xl font-bold tabular-nums", accentText[accent])}>{value}</div>
      {sub && <div className={clsx("text-xs mt-1", trendColor)}>{sub}</div>}
    </div>
  );
}
