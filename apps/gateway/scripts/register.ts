/**
 * One-time on-chain setup (devnet):
 *   1. initialize  — config PDA: verifier = operator, min stake, slash %, treasury
 *   2. register_provider — for every enabled provider, stakes USDC into its vault PDA
 *
 * Needs: `anchor build && anchor deploy`, funded keys (see `pnpm keys`), CHAIN_MODE=anchor in .env.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { REPO_ROOT, config, loadMarket } from "../src/config.ts";

const usd = (x: number) => new anchor.BN(Math.round(x * 1e6));
const loadKp = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8")) as number[]));

const market = loadMarket();
const connection = new Connection(config.chain.rpcUrl, "confirmed");
const operator = loadKp(config.chain.operatorKeypair);
const idl = JSON.parse(readFileSync(config.chain.idlPath, "utf8"));
if (config.chain.programId) idl.address = config.chain.programId;
const mint = new PublicKey(config.chain.usdcMint);

const programFor = (kp: Keypair) =>
  new anchor.Program(idl, new anchor.AnchorProvider(connection, new anchor.Wallet(kp), { commitment: "confirmed" }));

const program = programFor(operator);
const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], program.programId);

// 1. initialize
if (!(await connection.getAccountInfo(configPda))) {
  const treasury = await getOrCreateAssociatedTokenAccount(connection, operator, mint, operator.publicKey);
  const sig = await program.methods
    .initialize!(operator.publicKey, usd(market.staking.minStakeUsd), market.staking.slashBps)
    .accountsPartial({ admin: operator.publicKey, config: configPda, usdcMint: mint, treasury: treasury.address })
    .rpc();
  console.log(`initialize ✓ ${sig}`);
} else {
  console.log("config already initialized");
}

// 2. register providers
for (const p of market.providers) {
  const kp = loadKp(resolve(REPO_ROOT, "keys", `${p.id}.json`));
  const [providerPda] = PublicKey.findProgramAddressSync([Buffer.from("provider"), kp.publicKey.toBuffer()], program.programId);
  if (await connection.getAccountInfo(providerPda)) {
    console.log(`${p.id}: already registered`);
    continue;
  }
  const source = await getOrCreateAssociatedTokenAccount(connection, operator, mint, kp.publicKey);
  if (Number(source.amount) < p.stakeUsd * 1e6) {
    console.log(`${p.id}: needs ${p.stakeUsd} USDC at ${kp.publicKey.toBase58()} (has ${Number(source.amount) / 1e6}) — skipped`);
    continue;
  }
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), providerPda.toBuffer()], program.programId);
  const sig = await programFor(kp)
    .methods.registerProvider!(p.id, p.model, usd(p.priceUsd), usd(p.stakeUsd))
    .accountsPartial({
      authority: kp.publicKey,
      config: configPda,
      provider: providerPda,
      vault,
      authorityToken: source.address,
      usdcMint: mint,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
  console.log(`${p.id}: registered with $${p.stakeUsd} stake ✓ ${sig}`);
}
