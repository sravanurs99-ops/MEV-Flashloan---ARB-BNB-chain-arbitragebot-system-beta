"use client";
import { useState, useEffect } from "react";
import { api } from "../lib/api";

// Field metadata — defines label, hint, group, and whether secret
const FIELD_META: Record<string, { label?: string; hint?: string; group?: string; secret?: boolean; readOnly?: boolean }> = {
  // ── Wallet
  WALLET_PRIVATE_KEY:      { group: "Wallet",       secret: true,  hint: "64-char hex, no 0x prefix" },
  DEPLOYER_PRIVATE_KEY:    { group: "Wallet",       secret: true,  hint: "Same as wallet key unless separate deployer" },
  FLASHBOTS_SIGNING_KEY:   { group: "Wallet",       secret: true,  hint: "Separate key for Flashbots bundle signing" },

  // ── RPC — ETH
  ETH_RPC_URL_1:           { group: "RPC — Ethereum",               hint: "Primary HTTPS endpoint" },
  ETH_RPC_URL_2:           { group: "RPC — Ethereum",               hint: "Fallback HTTPS endpoint (optional)" },
  ETH_WS_URL_1:            { group: "RPC — Ethereum",               hint: "WebSocket endpoint for live events" },

  // ── RPC — ARB
  ARB_RPC_URL_1:           { group: "RPC — Arbitrum",               hint: "Primary HTTPS endpoint" },
  ARB_RPC_URL_2:           { group: "RPC — Arbitrum",               hint: "Fallback HTTPS endpoint (optional)" },
  ARB_WS_URL_1:            { group: "RPC — Arbitrum",               hint: "WebSocket endpoint" },

  // ── RPC — BSC
  BSC_RPC_URL_1:           { group: "RPC — BSC",                    hint: "Primary HTTPS endpoint" },
  BSC_RPC_URL_2:           { group: "RPC — BSC",                    hint: "Fallback HTTPS endpoint (optional)" },
  BSC_WS_URL_1:            { group: "RPC — BSC",                    hint: "WebSocket endpoint" },

  // ── Contracts
  CONTRACT_ADDRESS_ETH:    { group: "Contracts",                    hint: "Deployed FlashArb contract on ETH" },
  CONTRACT_ADDRESS_ARB:    { group: "Contracts",                    hint: "Deployed FlashArb contract on ARB" },
  CONTRACT_ADDRESS_BSC:    { group: "Contracts",                    hint: "Deployed FlashArb contract on BSC" },

  // ── API Keys
  ETHERSCAN_API_KEY:       { group: "API Keys", secret: true,
    hint: "Etherscan V2 — single key covers ETH, ARB (42161), BSC (56), and 60+ chains. Get one at etherscan.io/myapikey" },

  // ── Strategy
  MIN_PROFIT_USD:          { group: "Strategy",    hint: "Minimum net profit in USD to consider a trade" },
  MIN_CONFIDENCE:          { group: "Strategy",    hint: "Confidence score threshold (0–1)" },
  MAX_SLIPPAGE_BPS:        { group: "Strategy",    hint: "Max slippage in basis points (50 = 0.5%)" },
  MAX_GAS_PRICE_GWEI:      { group: "Strategy",    hint: "Max acceptable gas price in Gwei" },
  GAS_PROFIT_MULTIPLIER:   { group: "Strategy",    hint: "Profit must be ≥ N × gas cost" },
  RISK_LIMIT_USD:          { group: "Strategy",    hint: "Max cumulative loss before bot pauses" },
  MAX_CONCURRENT_TRADES:   { group: "Strategy",    hint: "Max parallel trades" },
  MAX_TRADE_SIZE_WEI:      { group: "Strategy",    hint: "Max flash loan size in wei" },
  MIN_TRADE_SIZE_WEI:      { group: "Strategy",    hint: "Min flash loan size in wei" },
  AUTO_TRADE_ENABLED:      { group: "Strategy",    hint: "true = bot auto-executes; false = manual only" },
  SIMULATION_ENABLED:      { group: "Strategy",    hint: "Simulate before submitting" },

  // ── Server
  PORT:                    { group: "Server" },
  WS_PORT:                 { group: "Server" },
  LOG_LEVEL:               { group: "Server",      hint: "debug | info | warn | error" },
  FRONTEND_URL:            { group: "Server" },
  ACTIVE_CHAINS:           { group: "Server",      hint: "Comma-separated: 1=ETH, 42161=ARB, 56=BSC" },
};

const GROUP_ORDER = ["Wallet", "API Keys", "Contracts", "RPC — Ethereum", "RPC — Arbitrum", "RPC — BSC", "Strategy", "Server"];

export function SettingsPanel() {
  const [envData, setEnvData] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});

  useEffect(() => { loadEnv(); }, []);

  const loadEnv = async () => {
    setLoading(true);
    try { setEnvData(await api.getEnv()); } catch { setMessage("Failed to load environment variables"); }
    setLoading(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true); setMessage("");
    try { await api.updateEnv(envData); setMessage("✓ Saved — restart bot to apply changes."); }
    catch { setMessage("✗ Failed to save settings"); }
    setSaving(false);
  };

  if (loading) return <div className="c-muted" style={{ padding: 20, fontSize: 11 }}>Loading env…</div>;

  // Group keys
  const groups: Record<string, string[]> = {};
  for (const key of Object.keys(envData)) {
    const g = FIELD_META[key]?.group ?? "Other";
    if (!groups[g]) groups[g] = [];
    groups[g].push(key);
  }
  const orderedGroups = [
    ...GROUP_ORDER.filter(g => groups[g]),
    ...Object.keys(groups).filter(g => !GROUP_ORDER.includes(g)),
  ];

  return (
    <div style={{ maxWidth: 900, display: "flex", flexDirection: "column", gap: 0 }}>
      {/* Header */}
      <div className="bb-panel-header" style={{ borderTop: "2px solid var(--orange)", background: "var(--surface2)", padding: "8px 12px", marginBottom: 8 }}>
        <span className="bb-label c-orange">ENVIRONMENT CONFIGURATION</span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 9, color: "var(--muted)" }}>Changes write directly to .env → restart bot to apply</span>
        </div>
      </div>

      {/* Etherscan V2 notice */}
      <div style={{ background: "rgba(245,106,0,0.08)", border: "1px solid rgba(245,106,0,0.3)", padding: "8px 12px", marginBottom: 8, fontSize: 10 }}>
        <div style={{ fontWeight: 600, color: "var(--orange)", marginBottom: 3 }}>⚡ ETHERSCAN API V2 — SINGLE KEY FOR ALL CHAINS</div>
        <div className="c-muted">
          One <code>ETHERSCAN_API_KEY</code> covers <strong style={{ color: "var(--text)" }}>ETH (1)</strong>, <strong style={{ color: "var(--text)" }}>Arbitrum (42161)</strong>,{" "}
          <strong style={{ color: "var(--text)" }}>BSC (56)</strong>, and 60+ other EVM chains.
          Separate ARBISCAN / BSCSCAN keys are <strong style={{ color: "var(--red)" }}>not needed</strong>.
          Query by including <code style={{ color: "var(--orange)" }}>chainid=56</code> in requests.
          {" "}Get your key at <a href="https://etherscan.io/myapikey" target="_blank" rel="noopener noreferrer" style={{ color: "var(--blue)" }}>etherscan.io/myapikey</a>.
        </div>
      </div>

      {message && (
        <div style={{
          padding: "6px 12px", marginBottom: 8, fontSize: 10, fontWeight: 600,
          background: message.includes("✓") ? "var(--green-d)" : "var(--red-d)",
          border: `1px solid ${message.includes("✓") ? "rgba(0,194,122,0.4)" : "rgba(229,56,59,0.4)"}`,
          color: message.includes("✓") ? "var(--green)" : "var(--red)",
        }}>{message}</div>
      )}

      <form onSubmit={handleSave}>
        {orderedGroups.map(group => (
          <div key={group} className="bb-panel" style={{ marginBottom: 8 }}>
            <div className="bb-panel-header">
              <span className="bb-label c-orange">{group.toUpperCase()}</span>
            </div>
            <div style={{ padding: "6px 0" }}>
              {(groups[group] || []).map(key => {
                const meta = FIELD_META[key] ?? {};
                const isSecret = meta.secret ?? (key.includes("KEY") || key.includes("SECRET") || key.includes("PRIVATE"));
                const visible = showSecrets[key];
                return (
                  <div key={key} style={{ display: "grid", gridTemplateColumns: "220px 1fr", alignItems: "start", borderBottom: "1px solid var(--border)", padding: "5px 10px", gap: 10 }}>
                    <div>
                      <div className="bb-label" style={{ color: key === "ETHERSCAN_API_KEY" ? "var(--orange)" : undefined }}>{key}</div>
                      {meta.hint && <div style={{ fontSize: 9, color: "var(--muted)", marginTop: 2, lineHeight: 1.4 }}>{meta.hint}</div>}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <input
                        type={isSecret && !visible ? "password" : "text"}
                        value={envData[key] ?? ""}
                        onChange={e => setEnvData(prev => ({ ...prev, [key]: e.target.value }))}
                        className="bb-input"
                        style={{ flex: 1, fontFamily: "monospace", fontSize: 10 }}
                        placeholder={isSecret ? "••••••••" : ""}
                      />
                      {isSecret && (
                        <button type="button" className="bb-btn" style={{ padding: "3px 7px", flexShrink: 0 }}
                          onClick={() => setShowSecrets(p => ({ ...p, [key]: !p[key] }))}>
                          {visible ? "HIDE" : "SHOW"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <button type="submit" disabled={saving} className="bb-btn bb-btn-green"
          style={{ width: "100%", padding: "8px", fontSize: 11, fontWeight: 600, marginTop: 4 }}>
          {saving ? "SAVING…" : "✓ SAVE CONFIGURATION"}
        </button>
      </form>
    </div>
  );
}
