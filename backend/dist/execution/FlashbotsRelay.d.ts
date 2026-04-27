import { RPCManager } from "../infrastructure/RPCManager";
interface SimulationResult {
    bundleHash: string;
    coinbaseDiff: bigint;
    gasFees: bigint;
    results: Array<{
        txHash: string;
        gasUsed: number;
        revert?: string;
        value: string;
    }>;
    totalGasUsed: number;
    firstRevert?: string;
}
export declare class FlashbotsRelay {
    private rpc;
    private readonly authSigner;
    private readonly relayUrl;
    private sentBundles;
    constructor(signingKey: string, relayUrl: string, rpc: RPCManager);
    sendBundle(signedTxs: string[], targetBlockNumber: number, options?: {
        simulate?: boolean;
        maxBlocks?: number;
    }): Promise<{
        bundleHash: string;
        targetBlock: number;
    }[]>;
    simulateBundle(signedTxs: string[], blockNumber: number): Promise<SimulationResult>;
    checkBundleInclusion(bundleHash: string): Promise<{
        included: boolean;
        blockNumber?: number;
    }>;
    private _sendBundleToRelay;
    private _signedFetch;
    get authAddress(): string;
}
export {};
//# sourceMappingURL=FlashbotsRelay.d.ts.map