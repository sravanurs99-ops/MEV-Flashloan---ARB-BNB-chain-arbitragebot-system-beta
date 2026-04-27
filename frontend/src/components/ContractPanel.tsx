import { useState, useEffect } from "react";
import { api } from "../lib/api";

interface ContractPanelProps {
  onDeploySuccess?: () => void;
}

export function ContractPanel({ onDeploySuccess }: ContractPanelProps) {
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [deploying, setDeploying] = useState(false);
  const [message, setMessage] = useState("");
  const [chainId, setChainId] = useState(1);

  useEffect(() => {
    loadCode();
  }, []);

  const loadCode = async () => {
    setLoading(true);
    try {
      const data = await api.getContractCode();
      setCode(data.code);
    } catch (e) {
      console.error(e);
      setMessage("Failed to load contract code. Ensure FlashArbitrage.sol exists.");
    }
    setLoading(false);
  };

  const handleDeploy = async () => {
    if (!confirm(`Are you sure you want to deploy the contract to chain ${chainId}? This will use gas from your configured WALLET_PRIVATE_KEY.`)) {
      return;
    }
    setDeploying(true);
    setMessage("Deploying... this may take a minute.");
    try {
      const res = await api.deployContract(chainId);
      setMessage(`Success! Contract deployed at ${res.address} on chain ${chainId}.`);
      onDeploySuccess?.();
    } catch (e: any) {
      console.error(e);
      setMessage(`Deployment failed: ${e.message}`);
    }
    setDeploying(false);
  };

  return (
    <div className="bg-cyber-dark/80 backdrop-blur-md border border-[var(--cyber-accent)]/30 rounded-xl p-6 shadow-glow grid grid-cols-1 md:grid-cols-3 gap-6 h-full">
      
      {/* Code Viewer */}
      <div className="md:col-span-2 flex flex-col h-[75vh]">
        <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <span className="text-[var(--cyber-accent)]">📄</span> FlashArbitrage.sol (Flattened)
        </h2>
        {loading ? (
          <div className="text-white">Loading code...</div>
        ) : (
          <textarea
            readOnly
            value={code}
            className="flex-1 bg-black/60 border border-gray-700 text-gray-300 p-4 rounded focus:outline-none font-mono text-sm w-full custom-scrollbar resize-none"
          />
        )}
      </div>

      {/* Deploy Control */}
      <div className="flex flex-col h-full border-l border-gray-800 pl-6">
        <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
          <span className="text-[var(--cyber-purple)]">🚀</span> Deploy Contract
        </h2>
        
        <p className="text-sm text-gray-400 mb-6">
          Deploying the smart contract requires Hardhat. The code displayed contains no external imports. Make sure your WALLET_PRIVATE_KEY and RPC URLs are configured in Settings.
        </p>

        <div className="mb-6">
          <label className="text-xs font-mono text-[var(--cyber-accent)] mb-1 uppercase block">Target Chain</label>
          <select 
            value={chainId} 
            onChange={(e) => setChainId(Number(e.target.value))}
            className="w-full bg-black/50 border border-gray-700 text-white p-3 rounded focus:border-[var(--cyber-accent)] focus:outline-none font-mono text-sm"
          >
            <option value={1}>Ethereum (1)</option>
            <option value={42161}>Arbitrum (42161)</option>
            <option value={56}>BSC (56)</option>
          </select>
        </div>

        {message && (
          <div className={`p-4 mb-6 rounded text-sm ${message.includes("Success") ? "bg-green-500/20 border-green-500/50 text-green-300" : "bg-blue-500/20 border-blue-500/50 text-blue-300"} border`}>
            {message}
          </div>
        )}

        <button 
          onClick={handleDeploy}
          disabled={deploying || loading}
          className="w-full bg-[var(--cyber-purple)] hover:bg-[var(--cyber-purple)]/80 text-white font-bold py-4 px-4 rounded transition-all disabled:opacity-50 mt-auto"
        >
          {deploying ? "Deploying..." : "Compile & Deploy"}
        </button>
      </div>

    </div>
  );
}
