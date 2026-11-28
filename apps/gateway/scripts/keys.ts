/**
 * Creates local keypairs (Solana CLI format) in ./keys:
 *   operator.json   gateway/verifier authority (signs post_receipts, record_check)
 *   <provider>.json each provider's authority = receipt signer = payTo wallet
 *   agent.json      demo agent wallet (pays for calls with USDC)
 */
import { resolve } from "node:path";
import { bs58 } from "@rachma/shared";
import { REPO_ROOT, loadMarket } from "../src/config.ts";
import { loadOrCreateKeypair } from "../src/keys.ts";

const names = ["operator", "agent", ...loadMarket().providers.map((p) => p.id)];
console.log("\nKeypairs in ./keys\n");
for (const name of names) {
  const { kp, created } = loadOrCreateKeypair(resolve(REPO_ROOT, "keys", `${name}.json`));
  console.log(`  ${created ? "new " : "have"}  ${name.padEnd(16)} ${kp.publicKey}`);
  if (name === "agent") console.log(`        SVM_PRIVATE_KEY=${bs58.encode(kp.secretKey)}   ← put in .env for the agent/MCP`);
}
console.log(`
Devnet funding:
  SOL  → solana airdrop 2 <address> --url devnet   (operator, agent, each provider)
  USDC → https://faucet.circle.com (Solana Devnet)  (agent for payments, providers for stake)
`);
