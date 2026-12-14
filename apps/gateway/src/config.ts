import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const GATEWAY_ROOT = resolve(here, "..");
export const REPO_ROOT = resolve(GATEWAY_ROOT, "../..");

export interface UpstreamConfig {
  kind: "openai" | "mock";
  baseUrl?: string;
  apiKeyEnv?: string;
  upstreamModel?: string;
}

export interface ProviderConfig extends UpstreamConfig {
  id: string;
  name: string;
  model: string;
  priceUsd: number;
  stakeUsd: number;
  enabled: boolean;
  /** Path to the provider's Solana keypair JSON. Defaults to keys/<id>.json. */
  keypair?: string;
  /** Demo only: serve a different model than the one claimed. */
  cheat?: { servesModel: string };
}

export interface MarketConfig {
  providers: ProviderConfig[];
  references: Record<string, UpstreamConfig>;
  canaries: string[];
  staking: { minStakeUsd: number; slashBps: number };
}

const env = (k: string, d?: string): string => process.env[k] ?? d ?? "";
const num = (k: string, d: number): number => (process.env[k] ? Number(process.env[k]) : d);
const bool = (k: string, d: boolean): boolean => (process.env[k] ? process.env[k] === "true" : d);

/** Resolve a path from .env relative to the gateway folder. */
export const fromGateway = (p: string): string => resolve(GATEWAY_ROOT, p);

export const config = {
  port: num("PORT", 8402),
  /** Accounts database (SQLite). ":memory:" for throwaway runs. */
  dbPath: env("RACHMA_DB_PATH") === ":memory:" ? ":memory:" : fromGateway(env("RACHMA_DB_PATH", "data/rachma.db")),
  // Render sets RENDER_EXTERNAL_URL on its services.
  publicUrl: env("PUBLIC_URL", env("RENDER_EXTERNAL_URL", `http://localhost:${num("PORT", 8402)}`)),
  /**
   * Who may use /admin/*: wallets signed in with Sign-In With Solana, and/or a bearer token for scripts.
   * With neither set, only requests from this machine get in, so a fresh deploy is locked.
   */
  admin: {
    wallets: env("ADMIN_WALLETS")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    token: env("ADMIN_TOKEN"),
  },
  x402: {
    enabled: bool("X402_ENABLED", false),
    network: env("X402_NETWORK", "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1") as `${string}:${string}`,
    facilitatorUrl: env("X402_FACILITATOR_URL", "https://x402.org/facilitator"),
  },
  verify: {
    onStart: bool("VERIFY_ON_START", true),
    intervalSeconds: num("VERIFY_INTERVAL_SECONDS", 120),
    threshold: num("VERIFY_SIMILARITY_THRESHOLD", 0.6),
  },
  receipts: {
    batchSize: num("RECEIPT_BATCH_SIZE", 10),
    batchIntervalSeconds: num("RECEIPT_BATCH_INTERVAL_SECONDS", 60),
  },
  chain: {
    mode: env("CHAIN_MODE", "memory") as "memory" | "anchor",
    rpcUrl: env("SOLANA_RPC_URL", "https://api.devnet.solana.com"),
    programId: env("RACHMA_PROGRAM_ID"),
    idlPath: fromGateway(env("RACHMA_IDL_PATH", "../../target/idl/rachma.json")),
    operatorKeypair: fromGateway(env("OPERATOR_KEYPAIR", "../../keys/operator.json")),
    usdcMint: env("USDC_MINT", "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"),
  },
};

/** The market file. RACHMA_PROVIDERS_FILE picks another, e.g. providers.hosted.json for the public gateway. */
export function loadMarket(path = fromGateway(env("RACHMA_PROVIDERS_FILE", "providers.json"))): MarketConfig {
  const raw = JSON.parse(readFileSync(path, "utf8")) as MarketConfig;
  return { ...raw, providers: raw.providers.filter((p) => p.enabled) };
}
