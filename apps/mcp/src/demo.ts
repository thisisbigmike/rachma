/**
 * Demo script for the pitch video. No LLM needed: a budgeted "agent" loop.
 *
 *   1. Show the market: the cheater (BudgetLlama) is the cheapest.
 *   2. Run a spot-check → cheater fails, gets slashed, reputation drops.
 *   3. Agent routes with min reputation 90% → cheater excluded, honest provider picked.
 *   4. Agent spends its budget, checking every receipt signature locally.
 *   5. Receipts are batched into a Merkle root and posted on-chain; prove one receipt's inclusion.
 */
import { RachmaClient } from "@rachma/client";

const BASE = process.env.RACHMA_GATEWAY_URL ?? "http://localhost:8402";
// /admin/* takes ADMIN_TOKEN when the gateway sets one; a local gateway without one lets this machine in.
const ADMIN: Record<string, string> = process.env.ADMIN_TOKEN ? { authorization: `Bearer ${process.env.ADMIN_TOKEN}` } : {};
const BUDGET_USD = Number(process.env.DEMO_BUDGET_USD ?? 0.02);
const MODEL = "llama-3.3-70b";

const c = await RachmaClient.create({ baseUrl: BASE, svmPrivateKey: process.env.SVM_PRIVATE_KEY || undefined });
const step = (s: string) => console.log(`\n\x1b[35m▸ ${s}\x1b[0m`);
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const table = async () =>
  console.table(
    (await c.providers()).map((p) => ({ provider: p.name, model: p.model, price: `$${p.priceUsd}`, reputation: pct(p.reputation), stake: `$${p.stakeUsd}`, active: p.active })),
  );

step(`Agent online · wallet: ${c.wallet ?? "none (free local mode)"} · budget $${BUDGET_USD}`);
await table();

step("Verifier spot-checks every provider (canary prompts vs reference model)");
const sweep = (await (await fetch(`${BASE}/admin/verify`, { method: "POST", headers: ADMIN })).json()) as {
  results: { providerId: string; passed: boolean; similarity: number | null; slashedUsd: number; chainTx: string | null }[];
};
for (const r of sweep.results)
  console.log(`  ${r.passed ? "\x1b[32mPASS\x1b[0m" : "\x1b[31mFAIL\x1b[0m"} ${r.providerId.padEnd(14)} similarity ${r.similarity?.toFixed(2)}${r.slashedUsd ? `  slashed $${r.slashedUsd}` : ""}  tx ${r.chainTx}`);
await table();

step(`Agent routes: model=${MODEL}, min reputation 90%`);
const route = await c.route({ model: MODEL, minReputation: 0.9 });
for (const e of route.excluded) console.log(`  excluded ${e.id}: ${e.reason}`);
console.log(`  → picked ${route.pick?.name} at $${route.pick?.priceUsd}/call`);

step("Agent works through its task list until the budget runs out");
const tasks = [
  "Summarize today's SOL market in one line.",
  "Draft a tweet announcing Rachma.",
  "Classify this support ticket: 'my USDC withdrawal is stuck'.",
  "Translate 'payment received' into Yoruba.",
  "Give 3 names for a Lagos coffee shop.",
];
let spent = 0;
let lastReceipt = "";
for (let i = 0; spent < BUDGET_USD; i++) {
  const task = tasks[i % tasks.length]!;
  const r = await c.infer(task, { model: MODEL, minReputation: 0.9, maxPriceUsd: BUDGET_USD - spent });
  spent += r.provider.priceUsd;
  lastReceipt = r.receipt.id;
  console.log(`  ${r.receiptValid ? "✓" : "✗"} ${r.provider.id.padEnd(8)} $${r.provider.priceUsd}  ${r.latencyMs}ms  ${task.slice(0, 44).padEnd(44)} ${r.paymentTx ? `tx ${r.paymentTx.slice(0, 10)}…` : ""}`);
  if (spent + r.provider.priceUsd > BUDGET_USD) break;
}
console.log(`  spent $${spent.toFixed(4)} of $${BUDGET_USD}`);

step("Receipts → Merkle root → posted on-chain (post_receipts)");
await fetch(`${BASE}/admin/flush`, { method: "POST", headers: ADMIN });
const proof = await c.receipt(lastReceipt);
console.log(`  receipt   ${lastReceipt}`);
console.log(`  signature ${proof.signatureValid ? "valid" : "INVALID"} (signer ${proof.receipt.signer})`);
console.log(`  root      ${proof.inclusion?.root}`);
console.log(`  proof     ${proof.inclusion?.proof.length} hashes · tx ${proof.inclusion?.chainTx}`);
console.log("\nDone. Dashboard:", BASE);
