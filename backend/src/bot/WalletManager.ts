import { ethers } from "ethers";
import { RPCManager } from "../infrastructure/RPCManager";
import { ChainId } from "../types";
import { APP_CONFIG, TOKEN_LIST } from "../config/config";
import logger from "../infrastructure/Logger";

const SRC = "WalletManager";

export interface TokenBalance {
  symbol: string;
  address: string;
  balanceRaw: string;
  balanceFormatted: string;
}

export interface WalletStatus {
  address: string;
  nativeBalance: string;
  nativeBalanceFormatted: string;
  tokens: TokenBalance[];
}

const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)", 
  "function decimals() view returns (uint8)"
];

export class WalletManager {
  private walletAddress: string | null = null;
  private balances = new Map<ChainId, WalletStatus>();
  private activeChains: ChainId[];
  private rpcManagers: Map<ChainId, RPCManager>;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;

  constructor(rpcManagers: Map<ChainId, RPCManager>, activeChains: ChainId[]) {
    this.rpcManagers = rpcManagers;
    this.activeChains = activeChains;
    
    if (APP_CONFIG.walletPrivateKey) {
      try {
        const wallet = new ethers.Wallet(APP_CONFIG.walletPrivateKey);
        this.walletAddress = wallet.address;
        logger.info(SRC, `Initialized wallet monitor for address ${this.walletAddress}`);
      } catch (e) {
        logger.warn(SRC, "Invalid WALLET_PRIVATE_KEY provided.");
      }
    }
  }

  public getStatus(): Record<string, WalletStatus> {
    const res: Record<string, WalletStatus> = {};
    for (const [chainId, status] of this.balances.entries()) {
      res[chainId.toString()] = status;
    }
    return res;
  }

  public async updateBalances(): Promise<void> {
    if (!this.walletAddress) return;
    
    for (const chainId of this.activeChains) {
      const rpc = this.rpcManagers.get(chainId);
      if (!rpc) continue;
      
      const provider = rpc.getProvider();
      
      try {
        const nativeBalance = await provider.getBalance(this.walletAddress);
        
        const tokens: TokenBalance[] = [];
        // Support dynamic token parsing based on chainId
        const tokenMap = (TOKEN_LIST.ETH as any)[chainId.toString()];
        
        if (tokenMap) {
          for (const [symbol, info] of Object.entries(tokenMap) as any) {
            const contract = new ethers.Contract(info.address, ERC20_ABI, provider);
            const bal = await contract.balanceOf(this.walletAddress).catch(() => 0n);
            tokens.push({
              symbol,
              address: info.address,
              balanceRaw: bal.toString(),
              balanceFormatted: ethers.formatUnits(bal, info.decimals)
            });
          }
        }

        this.balances.set(chainId, {
          address: this.walletAddress,
          nativeBalance: nativeBalance.toString(),
          nativeBalanceFormatted: ethers.formatEther(nativeBalance),
          tokens
        });
      } catch (err) {
        logger.debug(SRC, `Failed to update balance for chain ${chainId}`);
      }
    }
  }

  public start(): void {
    if (!this.walletAddress) return;
    this.updateBalances(); // Initial fetch
    this.intervalTimer = setInterval(() => {
      this.updateBalances();
    }, 30_000);
  }

  public stop(): void {
    if (this.intervalTimer) clearInterval(this.intervalTimer);
  }
}
