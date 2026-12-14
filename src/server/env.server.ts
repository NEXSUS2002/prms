import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";

loadDotenv({ quiet: true });

export type ChainName = "local" | "sepolia";

const DEFAULT_MNEMONIC = "test test test test test test test test test test test junk";
const DEFAULT_SECRET = "prms-development-secret-change-me";
// Secrets that anyone can read: the default above and the example in .env.example. The secret signs sessions and
// keys the stored laboratory results, so a deployed server that used one of these could be signed in to as anyone.
const PUBLIC_SECRETS = new Set([DEFAULT_SECRET, "change-me-to-a-long-random-string-before-deploying"]);

function readDeployment(chain: ChainName): { address: `0x${string}`; deployBlock: number } | null {
  const file = resolve(process.cwd(), "deployments", `${chain}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

export function getEnv() {
  const chain = (process.env.CHAIN === "sepolia" ? "sepolia" : "local") as ChainName;
  const deployment = readDeployment(chain);
  const contractAddress = (process.env.CONTRACT_ADDRESS || deployment?.address || "") as `0x${string}` | "";
  const mnemonic = (process.env.WALLET_MNEMONIC || DEFAULT_MNEMONIC).replace(/^"|"$/g, "").trim();
  // The deployed server needs only the relayer's key. The phrase, which also yields the registrar's key and every
  // seeded user's key, is then kept off the server and used only by the deploy and seed scripts on your computer.
  const relayerKey = (process.env.RELAYER_PRIVATE_KEY || "").replace(/^"|"$/g, "").trim();
  if (relayerKey && !/^0x[0-9a-fA-F]{64}$/.test(relayerKey)) throw new Error("RELAYER_PRIVATE_KEY must be 0x followed by 64 hexadecimal characters.");
  if (chain === "sepolia" && !relayerKey && mnemonic === DEFAULT_MNEMONIC) {
    throw new Error("WALLET_MNEMONIC is still the public Hardhat test phrase. Set your own phrase (or RELAYER_PRIVATE_KEY) in .env before using Sepolia.");
  }
  // The value is used exactly as given (no trimming), so that a working deployment never sees its key change.
  const authSecret = process.env.BETTER_AUTH_SECRET || DEFAULT_SECRET;
  // Checked only where the app is deployed (Vercel sets VERCEL). Local scripts may still run with the example value
  // until `pnpm secret:rotate` replaces it, as the deployment steps describe.
  if (process.env.VERCEL && PUBLIC_SECRETS.has(authSecret.trim())) {
    throw new Error("BETTER_AUTH_SECRET is missing or is a publicly known value. Set a long random secret in the Vercel project settings, then redeploy.");
  }
  return {
    chain,
    chainId: chain === "sepolia" ? 11155111 : 31337,
    rpcUrl: process.env.RPC_URL || (chain === "sepolia" ? "https://ethereum-sepolia-rpc.publicnode.com" : "http://127.0.0.1:8545"),
    contractAddress,
    deployBlock: deployment?.deployBlock ?? 0,
    mnemonic,
    relayerKey: (relayerKey || null) as `0x${string}` | null,
    databaseUrl: process.env.DATABASE_URL?.trim() || "",
    authSecret,
    authUrl: process.env.BETTER_AUTH_URL || "http://localhost:3000",
    seedFundEth: process.env.SEED_FUND_ETH || "0.002",
  };
}
