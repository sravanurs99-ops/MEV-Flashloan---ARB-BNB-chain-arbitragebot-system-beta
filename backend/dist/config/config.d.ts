import { BotConfig, ChainConfig, DEXConfig, ChainId } from "../types";
export interface ChainProfile {
    minProfitUsd: number;
    minConfidence: number;
    maxGasPriceGwei: number;
    gasProfitMultiplier: number;
    flashbotsEnabled: boolean;
}
export declare const CHAIN_PROFILES: Record<ChainId, ChainProfile>;
export declare const CHAIN_CONFIGS: Record<ChainId, ChainConfig>;
export declare const DEX_CONFIGS: DEXConfig[];
export declare const BOT_CONFIG: BotConfig;
export declare const TOKEN_LIST: {
    ETH: {
        1: {
            WETH: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            USDC: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            USDT: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            DAI: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            WBTC: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            LINK: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
        };
        42161: {
            WETH: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            USDC: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            USDT: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            WBTC: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
        };
        56: {
            WBNB: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            BUSD: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            USDT: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
            ETH: {
                address: string;
                symbol: string;
                decimals: number;
                chainId: ChainId;
            };
        };
    };
};
export declare const APP_CONFIG: {
    port: number;
    wsPort: number;
    logLevel: string;
    activeChains: ChainId[];
    contractAddresses: Record<ChainId, string>;
    flashbotsSigningKey: string;
    walletPrivateKey: string;
    alchemyApiKey: string;
    ethPriceApiUrl: string;
};
declare const _default: {
    CHAIN_CONFIGS: Record<ChainId, ChainConfig>;
    DEX_CONFIGS: DEXConfig[];
    BOT_CONFIG: BotConfig;
    TOKEN_LIST: {
        ETH: {
            1: {
                WETH: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                USDC: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                USDT: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                DAI: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                WBTC: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                LINK: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
            };
            42161: {
                WETH: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                USDC: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                USDT: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                WBTC: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
            };
            56: {
                WBNB: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                BUSD: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                USDT: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
                ETH: {
                    address: string;
                    symbol: string;
                    decimals: number;
                    chainId: ChainId;
                };
            };
        };
    };
    APP_CONFIG: {
        port: number;
        wsPort: number;
        logLevel: string;
        activeChains: ChainId[];
        contractAddresses: Record<ChainId, string>;
        flashbotsSigningKey: string;
        walletPrivateKey: string;
        alchemyApiKey: string;
        ethPriceApiUrl: string;
    };
};
export default _default;
//# sourceMappingURL=config.d.ts.map