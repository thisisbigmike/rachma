/**
 * Devnet readiness for paid mode (x402). Safe to re-run.
 *   1. Shows SOL and USDC for the operator, the agent and every enabled provider.
 *   2. Creates each provider's USDC token account (operator pays the rent). x402's exact SVM
 *      scheme transfers into the payTo's associated token account and does not create it,
 *      so a provider without one cannot be paid.
 *
 * Needs: `pnpm keys`, and SOL on the operator (https://faucet.solana.com).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount } from "@solana/spl-token";
import { REPO_ROOT, config, loadMarket } from "../src/config.ts";

const loadKp = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8")) as number[]));
const MIN_OPERATOR_SOL = 0.01;

const connection = new Connection(config.chain.rpcUrl, "confirmed");
const mint = new PublicKey(config.chain.usdcMint);
const operator = loadKp(config.chain.operatorKeypair);
const agent = loadKp(resolve(REPO_ROOT, "keys", "agent.json"));
const providers = loadMarket().providers.map((p) => ({ id: p.id, kp: loadKp(resolve(REPO_ROOT, "keys", `${p.id}.json`)) }));

async function usdc(owner: PublicKey): Promise<number | null> {
  try {
    return Number((await getAccount(connection, getAssociatedTokenAddressSync(mint, owner))).amount) / 1e6;
  } catch {
    return null; // no token account yet
  }
}

async function show(name: string, owner: PublicKey) {
  const sol = (await connection.getBalance(owner)) / LAMPORTS_PER_SOL;
  const u = await usdc(owner);
  console.log(`  ${name.padEnd(14)} ${owner.toBase58().padEnd(44)} ${sol.toFixed(3).padStart(8)} SOL  ${u === null ? "no USDC account" : `${u} USDC`}`);
  return { sol, usdc: u };
}

console.log(`\nDevnet balances (${config.chain.rpcUrl}, USDC mint ${mint.toBase58()})\n`);
const op = await show("operator", operator.publicKey);
const ag = await show("agent", agent.publicKey);
const missing: typeof providers = [];
for (const p of providers) if ((await show(p.id, p.kp.publicKey)).usdc === null) missing.push(p);

if (missing.length) {
  if (op.sol < MIN_OPERATOR_SOL) {
    console.log(`\n  ${missing.map((p) => p.id).join(", ")} cannot be paid yet: no USDC account.`);
    console.log(`  Fund the operator with devnet SOL (https://faucet.solana.com → ${operator.publicKey.toBase58()}), then re-run.`);
  } else {
    console.log("");
    for (const p of missing) {
      const ata = await getOrCreateAssociatedTokenAccount(connection, operator, mint, p.kp.publicKey);
      console.log(`  ${p.id}: USDC account created ✓ ${ata.address.toBase58()}`);
    }
  }
}

if (!ag.usdc) console.log(`\n  Agent has no USDC: https://faucet.circle.com → Solana Devnet → ${agent.publicKey.toBase58()}`);
console.log(`\n  Paid mode ${config.x402.enabled ? "ON" : "OFF"} (X402_ENABLED) · ${process.env.SVM_PRIVATE_KEY ? "agent key set" : "SVM_PRIVATE_KEY missing"}\n`);
