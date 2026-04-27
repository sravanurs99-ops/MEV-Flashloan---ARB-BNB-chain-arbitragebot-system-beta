"use client";
import { BotStatus } from "../lib/api";

const CHAIN_NAME: Record<number, string> = { 1: "ETH", 42161: "ARB", 56: "BSC" };
const NATIVE_SYM: Record<number, string> = { 1: "ETH", 42161: "ETH", 56: "BNB" };

// Always show all active chains — even if walletStatus hasn't loaded yet
export function WalletStatusPanel({ botStatus }: { botStatus: BotStatus | null }) {
  // Derive which chains to display: from walletStatus keys OR from activeChains OR contractAddresses
  const chainIds: number[] = (() => {
    if (botStatus?.walletStatus && Object.keys(botStatus.walletStatus).length > 0) {
      return Object.keys(botStatus.walletStatus).map(Number);
    }
    if (botStatus?.activeChains && botStatus.activeChains.length > 0) {
      return botStatus.activeChains;
    }
    if (botStatus?.contractAddresses) {
      return Object.keys(botStatus.contractAddresses).map(Number).filter(id => id > 0);
    }
    return [];
  })();

  // Always render — show placeholder if no data yet
  if (!botStatus) {
    return (
      <div style={{ display: "flex", alignItems: "center", padding: "8px 12px", background: "var(--surface2)", borderBottom: "1px solid var(--border)", gap: 8 }}>
        <div className="dot dot-dim" />
        <span style={{ fontSize: 9, color: "var(--muted)" }}>WALLET — CONNECTING TO BOT…</span>
      </div>
    );
  }

  if (chainIds.length === 0) {
    return (
      <div style={{ display: "flex", alignItems: "center", padding: "8px 12px", background: "var(--surface2)", borderBottom: "1px solid var(--border)", gap: 8 }}>
        <div className="dot dot-red" />
        <span style={{ fontSize: 9, color: "var(--red)" }}>NO ACTIVE CHAINS — set ACTIVE_CHAINS in .env and restart the bot</span>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${chainIds.length}, 1fr)`, borderBottom: "1px solid var(--border)" }}>
      {chainIds.map(cid => {
        const name    = CHAIN_NAME[cid] ?? `CHAIN:${cid}`;
        const native  = NATIVE_SYM[cid] ?? "?";
        const wallet  = botStatus.walletStatus?.[String(cid)];
        const contract = botStatus.contractAddresses?.[cid];
        const isDeployed = !!contract && contract.length > 10 && !contract.includes("0x...");
        const nativeBal = wallet ? parseFloat(wallet.nativeBalanceFormatted) : null;
        const hasWallet = !!wallet;

        return (
          <div key={cid} style={{
            borderRight: "1px solid var(--border)",
            padding: "8px 12px",
            background: "var(--surface2)",
          }}>
            {/* Chain header row */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ background: "var(--orange)", color: "#000", fontSize: 8, fontWeight: 700, padding: "1px 5px", letterSpacing: "0.1em" }}>
                  {name}
                </span>
                <span className="bb-label">WALLET</span>
              </div>
              {/* Contract status badge */}
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <div className={`dot ${isDeployed ? "dot-green" : "dot-red"}`} />
                <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: "0.1em" }} className={isDeployed ? "c-green" : "c-red"}>
                  {isDeployed ? "CONTRACT ✓" : "NO CONTRACT"}
                </span>
              </div>
            </div>

            {/* Contract address — always show row, dash if not deployed */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 5 }}>
              <div>
                <div className="bb-label">CONTRACT ADDRESS</div>
                <div style={{ fontSize: 9, fontFamily: "monospace", color: isDeployed ? "#aaa" : "var(--muted)", marginTop: 1 }}>
                  {isDeployed
                    ? `${contract!.slice(0, 10)}…${contract!.slice(-8)}`
                    : "— not deployed —"}
                </div>
              </div>
              <div>
                <div className="bb-label">WALLET ADDRESS</div>
                <div style={{ fontSize: 9, fontFamily: "monospace", color: hasWallet ? "#aaa" : "var(--muted)", marginTop: 1 }}>
                  {hasWallet
                    ? `${wallet!.address.slice(0, 8)}…${wallet!.address.slice(-6)}`
                    : "— pending —"}
                </div>
              </div>
            </div>

            {/* Native balance — big number */}
            <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 5, borderBottom: "1px solid var(--border)", paddingBottom: 5 }}>
              <span className="bb-label">GAS ({native})</span>
              {nativeBal !== null ? (
                <span className={`tabnum bb-value ${nativeBal < 0.01 ? "c-red" : nativeBal < 0.1 ? "c-yellow" : "c-green"}`}>
                  {nativeBal.toFixed(6)}
                </span>
              ) : (
                <span style={{ fontSize: 10, color: "var(--muted)" }}>fetching…</span>
              )}
              {/* Low gas warning */}
              {nativeBal !== null && nativeBal < 0.01 && (
                <span style={{ fontSize: 9, color: "var(--red)", fontWeight: 600 }}>⚠ LOW</span>
              )}
            </div>

            {/* Token balances grid */}
            {hasWallet && wallet!.tokens.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "3px 14px" }}>
                {wallet!.tokens.map(t => {
                  const bal = parseFloat(t.balanceFormatted);
                  return (
                    <div key={t.symbol} style={{ display: "flex", alignItems: "baseline", gap: 4 }}>
                      <span className="bb-label">{t.symbol}</span>
                      <span className="tabnum" style={{
                        fontSize: 10,
                        color: bal > 0 ? "var(--text)" : "var(--muted)",
                        fontWeight: bal > 0 ? 600 : 400,
                      }}>
                        {bal > 100000
                          ? bal.toLocaleString("en", { maximumFractionDigits: 0 })
                          : bal > 1000
                          ? bal.toLocaleString("en", { maximumFractionDigits: 2 })
                          : bal.toFixed(4)}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: 9, color: "var(--muted)" }}>
                {hasWallet ? "no token balances" : "⟳ fetching balances…"}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
