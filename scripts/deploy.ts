import { ethers } from "ethers";
import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

interface DeployConfig {
  chainId: number;
  name: string;
  rpcUrl: string;
  aaveProvider: string;
  routers: string[];
  tokens: string[];
}

const DEPLOY_CONFIGS: DeployConfig[] = [
  {
    chainId: 1,
    name: "Ethereum Mainnet",
    rpcUrl: process.env.ETH_RPC_URL_1!,
    aaveProvider: "0x2f39d218133AFaB8F2B819B1066c7E434Ad94E9e",
    routers: [
      "0xE592427A0AEce92De3Edee1F18E0157C05861564", // UniV3
      "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D", // UniV2
      "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F", // Sushi
    ],
    tokens: [
      "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
      "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // USDC
      "0xdAC17F958D2ee523a2206206994597C13D831ec7", // USDT
      "0x6B175474E89094C44Da98b954EedeAC495271d0F", // DAI
      "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", // WBTC
    ],
  },
];

async function deploy(cfg: DeployConfig) {
  console.log(`\n🚀 Deploying to ${cfg.name} (chainId: ${cfg.chainId})`);

  const provider = new ethers.JsonRpcProvider(cfg.rpcUrl);
  const wallet = new ethers.Wallet(process.env.DEPLOYER_PRIVATE_KEY!, provider);

  console.log(`   Deployer: ${wallet.address}`);
  const balance = await provider.getBalance(wallet.address);
  console.log(`   Balance:  ${ethers.formatEther(balance)} ETH`);

  if (balance < ethers.parseEther("0.05")) {
    throw new Error("Insufficient deployer balance (need ≥0.05 ETH)");
  }

  // Compile contracts
  console.log("   Compiling contracts...");
  execSync("npx hardhat compile", { cwd: path.resolve(__dirname, "../contracts"), stdio: "inherit" });

  // Read artifact
  const artifactPath = path.resolve(
    __dirname,
    "../contracts/artifacts/contracts/FlashArbitrage.sol/FlashArbitrage.json"
  );
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));

  // Deploy
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
  const gasPrice = await provider.getFeeData();

  console.log(`   Gas price: ${ethers.formatUnits(gasPrice.maxFeePerGas ?? 0n, "gwei")} gwei`);

  const contract = await factory.deploy(cfg.aaveProvider, {
    maxFeePerGas: (gasPrice.maxFeePerGas ?? 0n) * 12n / 10n, // 20% buffer
    maxPriorityFeePerGas: gasPrice.maxPriorityFeePerGas ?? ethers.parseUnits("2", "gwei"),
    gasLimit: 3_000_000n,
  });

  await contract.waitForDeployment();
  const address = await contract.getAddress();
  console.log(`   ✅ FlashArbitrage deployed: ${address}`);

  // Post-deploy configuration
  console.log("   Configuring contract...");
  const deployed = new ethers.Contract(address, artifact.abi, wallet);

  // Approve routers
  const routerTx = await deployed.setRouterApprovals(cfg.routers, true);
  await routerTx.wait();
  console.log(`   ✅ Routers approved: ${cfg.routers.length}`);

  // Approve tokens
  for (const token of cfg.tokens) {
    const tx = await deployed.setTokenApproval(token, true);
    await tx.wait();
  }
  console.log(`   ✅ Tokens approved: ${cfg.tokens.length}`);

  // Save deployment
  const deploymentFile = path.resolve(__dirname, `../deployments/${cfg.chainId}.json`);
  fs.mkdirSync(path.dirname(deploymentFile), { recursive: true });
  fs.writeFileSync(deploymentFile, JSON.stringify({
    chainId: cfg.chainId,
    network: cfg.name,
    address,
    deployer: wallet.address,
    deployedAt: new Date().toISOString(),
    txHash: contract.deploymentTransaction()?.hash,
  }, null, 2));

  console.log(`   📄 Deployment saved: ${deploymentFile}`);

  // Verify on Etherscan
  if (process.env.ETHERSCAN_API_KEY) {
    console.log("   Verifying on Etherscan (30s delay)...");
    await sleep(30_000);
    try {
      execSync(
        `npx hardhat verify --network ${networkName(cfg.chainId)} ${address} ${cfg.aaveProvider}`,
        { cwd: path.resolve(__dirname, "../contracts"), stdio: "inherit" }
      );
      console.log("   ✅ Contract verified");
    } catch {
      console.log("   ⚠️  Verification failed (manual verification may be needed)");
    }
  }

  return address;
}

function networkName(chainId: number): string {
  const names: Record<number, string> = { 1: "mainnet", 42161: "arbitrum", 56: "bsc" };
  return names[chainId] ?? "unknown";
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  const targetChain = parseInt(process.env.DEPLOY_CHAIN ?? "1");
  const cfg = DEPLOY_CONFIGS.find(c => c.chainId === targetChain);
  if (!cfg) throw new Error(`No deploy config for chainId ${targetChain}`);

  await deploy(cfg);
  console.log("\n✨ Deployment complete! Update .env with the contract address.");
}

main().catch(err => {
  console.error("Deploy failed:", err);
  process.exit(1);
});
