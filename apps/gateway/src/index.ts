import { serve } from "@hono/node-server";
import { config, loadMarket } from "./config.ts";
import { createChain } from "./chain.ts";
import { Registry } from "./registry.ts";
import { ReceiptStore } from "./receipts.ts";
import { Verifier } from "./verifier.ts";
import { createApp } from "./app.ts";

const market = loadMarket();
const registry = new Registry(market);
const chain = await createChain();
const receipts = new ReceiptStore(chain, registry, config.receipts.batchSize);
const verifier = new Verifier(market, registry, chain, config.verify.threshold);
const app = await createApp({ registry, receipts, verifier, chain });

serve({ fetch: app.fetch, port: config.port }, () => {
  console.log(`\n  Rachma gateway  →  ${config.publicUrl}`);
  console.log(`  chain: ${chain.mode} · providers: ${registry.list().map((p) => p.id).join(", ")}\n`);
});

if (config.verify.onStart) void verifier.sweep();
if (config.verify.intervalSeconds > 0) setInterval(() => void verifier.sweep(), config.verify.intervalSeconds * 1000);
if (config.receipts.batchIntervalSeconds > 0) setInterval(() => void receipts.flushAll(), config.receipts.batchIntervalSeconds * 1000);
