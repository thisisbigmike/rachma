import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { compress } from "hono/compress";
import {
  requestHash,
  responseHash,
  signReceipt,
  verifyMerkleProof,
  verifyReceipt,
  receiptLeaf,
  type ChatRequest,
  type ChatResponse,
  type Receipt,
  type RouteQuery,
} from "@rachma/shared";
import { GATEWAY_ROOT, config, loadMarket } from "./config.ts";
import type { Registry } from "./registry.ts";
import type { ReceiptStore } from "./receipts.ts";
import type { Verifier } from "./verifier.ts";
import type { ChainClient } from "./chain.ts";
import { openDb } from "./db.ts";
import { createAccounts } from "./accounts.ts";

/** Rachma extension fields an agent can put in an OpenAI-style request body. */
interface RachmaOptions {
  provider?: string;
  min_reputation?: number;
  max_price_usd?: number;
}
type Body = ChatRequest & { rachma?: RachmaOptions };

const PROVIDER_PATH = /^\/v1\/providers\/([^/]+)\/chat\/completions$/;

export interface Deps {
  registry: Registry;
  receipts: ReceiptStore;
  verifier: Verifier;
  chain: ChainClient;
}

/** Which provider a paid request goes to. Used by both the x402 price function and the handler. */
export function resolveProvider(registry: Registry, path: string, body: Body | undefined) {
  const direct = PROVIDER_PATH.exec(path)?.[1] ?? body?.rachma?.provider;
  if (direct) return registry.get(direct)?.listing() ?? null;
  const q: RouteQuery = {
    model: body?.model,
    minReputation: body?.rachma?.min_reputation,
    maxPriceUsd: body?.rachma?.max_price_usd,
  };
  return registry.route(q).pick;
}

export async function createApp({ registry, receipts, verifier, chain }: Deps) {
  const app = new Hono();
  app.use("*", cors({ origin: "*", exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "X-Rachma-Receipt-Id", "X-Rachma-Provider"] }));

  // ---------- accounts (Sign-In With Solana) ----------
  const cluster = /devnet/.test(config.chain.rpcUrl) ? "devnet" : /testnet/.test(config.chain.rpcUrl) ? "testnet" : "mainnet-beta";
  const accounts = createAccounts(openDb(), registry, cluster, config.admin);
  // Mounted before the paywall so it sees the settled payment on the way out.
  app.use("/v1/chat/completions", accounts.recordCalls);
  app.use("/v1/providers/:id/chat/completions", accounts.recordCalls);
  accounts.routes(app);

  // ---------- x402 paywall (USDC on Solana) ----------
  if (config.x402.enabled) {
    const { paymentMiddleware, x402ResourceServer } = await import("@x402/hono");
    const { ConfirmingFacilitatorClient } = await import("./facilitator.ts");
    const { ExactSvmScheme } = await import("@x402/svm/exact/server");
    const server = new x402ResourceServer(new ConfirmingFacilitatorClient({ url: config.x402.facilitatorUrl })).register(
      config.x402.network,
      new ExactSvmScheme(),
    );
    const pick = async (ctx: { path: string; adapter: { getBody?: () => unknown } }) =>
      resolveProvider(registry, ctx.path, (await ctx.adapter.getBody?.()) as Body | undefined);
    const accepts = {
      scheme: "exact",
      network: config.x402.network,
      maxTimeoutSeconds: 120,
      price: async (ctx: any) => `$${(await pick(ctx))?.priceUsd ?? 0.001}`,
      payTo: async (ctx: any) => (await pick(ctx))?.payTo ?? [...registry.providers.values()][0]!.keypair.publicKey,
    };
    app.use(
      paymentMiddleware(
        {
          "POST /v1/providers/:id/chat/completions": { accepts, description: "Rachma verified inference, one call", mimeType: "application/json", serviceName: "Rachma" },
          "POST /v1/chat/completions": { accepts, description: "Rachma verified inference, auto-routed", mimeType: "application/json", serviceName: "Rachma" },
        },
        server,
      ),
    );
    console.log(`[x402] paywall on: ${config.x402.network} via ${config.x402.facilitatorUrl}`);
  } else {
    console.log("[x402] paywall OFF (free local mode). Set X402_ENABLED=true for USDC payments.");
  }

  // ---------- discovery ----------
  app.get("/health", (c) => c.json({ ok: true, chain: chain.mode, x402: config.x402.enabled }));

  app.get("/v1/providers", (c) => c.json({ providers: registry.list() }));

  app.get("/v1/providers/:id", (c) => {
    const p = registry.get(c.req.param("id"));
    if (!p) return c.json({ error: "provider not found" }, 404);
    return c.json({
      provider: p.listing(),
      checks: verifier.results.filter((r) => r.providerId === p.id).slice(-20).reverse(),
      receipts: receipts.list(p.id, 20),
    });
  });

  app.get("/v1/route", (c) => {
    const n = (k: string) => (c.req.query(k) !== undefined ? Number(c.req.query(k)) : undefined);
    return c.json(registry.route({ model: c.req.query("model"), minReputation: n("min_reputation"), maxPriceUsd: n("max_price_usd") }));
  });

  /** What the UI needs to explain the market: rules, test prompts and where things live on-chain. */
  const market = loadMarket();
  app.get("/v1/config", (c) =>
    c.json({
      chain: chain.mode,
      cluster,
      programId: config.chain.programId || null,
      x402: { enabled: config.x402.enabled, network: config.x402.network },
      verify: { threshold: config.verify.threshold, canariesPerCheck: 2, canaries: market.canaries },
      staking: market.staking,
      receipts: config.receipts,
    }),
  );

  /** Live numbers for the landing page. */
  app.get("/v1/stats", (c) => {
    const providers = registry.list();
    const checks = verifier.results;
    const batches = receipts.listBatches(50);
    const lastSlash = [...checks].reverse().find((r) => r.slashedUsd > 0) ?? null;
    const lastBatch = batches.find((b) => b.chainTx) ?? null;
    const recent = receipts.list(undefined, 1)[0] ?? null;
    return c.json({
      providers: providers.length,
      active: providers.filter((p) => p.active).length,
      stakedUsd: providers.reduce((s, p) => s + p.stakeUsd, 0),
      slashes: providers.reduce((s, p) => s + p.slashes, 0),
      checks: checks.length,
      calls: providers.reduce((s, p) => s + p.calls, 0),
      receipts: receipts.list(undefined, 100000).length,
      batches: batches.length,
      users: accounts.users(),
      lastSlash: lastSlash && { providerId: lastSlash.providerId, slashedUsd: lastSlash.slashedUsd, chainTx: lastSlash.chainTx, at: lastSlash.timestamp },
      lastBatch: lastBatch && { providerId: lastBatch.providerId, calls: lastBatch.receiptIds.length, root: lastBatch.root, chainTx: lastBatch.chainTx, at: lastBatch.postedAt },
      lastCall: recent && {
        receiptId: recent.id,
        providerId: recent.providerId,
        provider: registry.get(recent.providerId)?.cfg.name ?? recent.providerId,
        priceMicroUsd: recent.priceMicroUsd,
        reputation: registry.get(recent.providerId)?.listing().reputation ?? null,
        at: recent.timestamp,
      },
    });
  });

  // ---------- inference ----------
  const infer = async (c: Context) => {
    let body: Body;
    try {
      body = await c.req.json<Body>();
    } catch {
      return c.json({ error: "invalid JSON body" }, 400);
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) return c.json({ error: "messages[] required" }, 400);

    const listing = resolveProvider(registry, c.req.path, body);
    if (!listing) return c.json({ error: "no provider matches your model / reputation / price limits" }, 404);
    const provider = registry.get(listing.id)!;
    if (!provider.active) return c.json({ error: `provider ${provider.id} is inactive` }, 403);

    const t0 = Date.now();
    let out;
    try {
      out = await provider.adapter.complete({ messages: body.messages, max_tokens: body.max_tokens, temperature: body.temperature });
    } catch (e) {
      return c.json({ error: `provider ${provider.id} failed: ${(e as Error).message}` }, 502);
    }
    const latency = Date.now() - t0;
    provider.recordLatency(latency);
    provider.calls++;

    const payHeader = c.req.header("PAYMENT-SIGNATURE") ?? c.req.header("X-PAYMENT") ?? null;
    const receipt: Receipt = signReceipt(
      {
        v: 1,
        id: `rcpt_${randomUUID()}`,
        providerId: provider.id,
        signer: provider.keypair.publicKey,
        model: provider.cfg.model,
        requestHash: requestHash(body),
        responseHash: responseHash(out.content),
        promptTokens: out.promptTokens,
        completionTokens: out.completionTokens,
        priceMicroUsd: Math.round(provider.cfg.priceUsd * 1e6),
        paymentRef: payHeader ? createHash("sha256").update(payHeader).digest("hex") : null,
        timestamp: Date.now(),
      },
      provider.keypair,
    );
    receipts.add(receipt);

    const response: ChatResponse & { rachma: unknown } = {
      id: `chatcmpl_${receipt.id}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: provider.cfg.model,
      choices: [{ index: 0, message: { role: "assistant", content: out.content }, finish_reason: "stop" }],
      usage: { prompt_tokens: out.promptTokens, completion_tokens: out.completionTokens, total_tokens: out.promptTokens + out.completionTokens },
      rachma: { provider: provider.listing(), receipt, latencyMs: latency },
    };
    c.header("X-Rachma-Receipt-Id", receipt.id);
    c.header("X-Rachma-Provider", provider.id);
    return c.json(response);
  };
  app.post("/v1/chat/completions", infer);
  app.post("/v1/providers/:id/chat/completions", infer);

  // ---------- receipts ----------
  app.get("/v1/receipts", (c) => c.json({ receipts: receipts.list(c.req.query("provider")), batches: receipts.listBatches(20) }));
  app.get("/v1/receipts/:id", (c) => {
    const r = receipts.get(c.req.param("id"));
    return r ? c.json({ receipt: r, signatureValid: verifyReceipt(r), inclusion: receipts.proof(r.id) }) : c.json({ error: "not found" }, 404);
  });
  /** Anyone can check a receipt: signature, and inclusion in an on-chain batch root. */
  app.post("/v1/receipts/verify", async (c) => {
    const { receipt, proof, root } = await c.req.json<{ receipt: Receipt; proof?: string[]; root?: string }>();
    const signatureValid = verifyReceipt(receipt);
    const included = proof && root ? verifyMerkleProof(receiptLeaf(receipt), proof, root) : null;
    return c.json({ signatureValid, included });
  });

  // ---------- verification ----------
  app.get("/v1/checks", (c) => c.json({ checks: verifier.results.slice(-50).reverse() }));
  // ---------- admin (behind the guard in accounts.ts: admin wallet, ADMIN_TOKEN, or local-only) ----------
  app.get("/admin/overview", (c) =>
    c.json({
      accounts: accounts.summary(),
      gateway: {
        chain: chain.mode,
        cluster,
        programId: config.chain.programId || null,
        publicUrl: config.publicUrl,
        x402: config.x402,
        verify: config.verify,
        receipts: config.receipts,
      },
    }),
  );
  app.post("/admin/verify", async (c) => c.json({ results: await verifier.sweep() }));
  app.post("/admin/verify/:id", async (c) => {
    const p = registry.get(c.req.param("id"));
    return p ? c.json({ result: await verifier.check(p) }) : c.json({ error: "not found" }, 404);
  });
  app.post("/admin/flush", async (c) => {
    await receipts.flushAll();
    return c.json({ batches: receipts.listBatches(20) });
  });

  // ---------- web: landing page at /, the app at /app, its assets under /static ----------
  // Browsers revalidate every load (no-cache) but get a body only when it changed (ETag → 304), gzipped.
  const etag = (body: string | Uint8Array) => `W/"${createHash("sha1").update(body).digest("base64url")}"`;
  const fresh = (c: Context, tag: string) => c.req.header("if-none-match") === tag;
  const page = (name: string) => {
    const html = readFileSync(resolve(GATEWAY_ROOT, "public", name), "utf8");
    const tag = etag(html);
    return (c: Context) => (fresh(c, tag) ? c.body(null, 304, { etag: tag }) : c.html(html, 200, { etag: tag, "cache-control": "no-cache" }));
  };
  app.get("/", compress(), page("index.html"));
  app.get("/app", compress(), page("app.html"));
  const types: Record<string, string> = { css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png" };
  app.get("/static/:file", compress(), (c) => {
    const file = c.req.param("file");
    const type = types[file.split(".").pop() ?? ""];
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(file) || !type) return c.notFound();
    let body: Uint8Array<ArrayBuffer>;
    try {
      body = readFileSync(resolve(GATEWAY_ROOT, "public/static", file));
    } catch {
      return c.notFound();
    }
    const tag = etag(body);
    if (fresh(c, tag)) return c.body(null, 304, { etag: tag, "cache-control": "no-cache" });
    return c.body(body, 200, { "content-type": type, "cache-control": "no-cache", etag: tag });
  });

  return app;
}
