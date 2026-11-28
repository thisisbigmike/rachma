import { hashJson, sha256Hex, textSimilarity, type CheckResult } from "@rachma/shared";
import type { ChainClient } from "./chain.ts";
import type { MarketConfig } from "./config.ts";
import { buildAdapter, type Provider, type Registry } from "./registry.ts";
import type { UpstreamAdapter } from "./providers/types.ts";

/**
 * Spot-check verifier.
 *
 * For each provider: send canary prompts at temperature 0 to the provider and to a trusted
 * reference for the model it claims. If the median similarity is under the threshold, the
 * provider is probably serving a different model → failed check → stake slashed on-chain.
 *
 * Solana does not verify inference. This verifier does; Solana records the result and moves the stake.
 * Production: canaries must go through the provider's public endpoint and look like normal traffic.
 */
export class Verifier {
  private references = new Map<string, UpstreamAdapter>();
  private refCache = new Map<string, string>();
  readonly results: CheckResult[] = [];

  constructor(
    private market: MarketConfig,
    private registry: Registry,
    private chain: ChainClient,
    private threshold: number,
    private canariesPerCheck = 2,
  ) {}

  private reference(model: string): UpstreamAdapter {
    let ref = this.references.get(model);
    if (!ref) {
      const cfg = this.market.references[model];
      if (!cfg) throw new Error(`no reference configured for model ${model}`);
      ref = buildAdapter(cfg, model);
      this.references.set(model, ref);
    }
    return ref;
  }

  private async referenceOutput(model: string, prompt: string): Promise<string> {
    const key = `${model}|${prompt}`;
    const hit = this.refCache.get(key);
    if (hit !== undefined) return hit;
    const out = await this.reference(model).complete({ messages: [{ role: "user", content: prompt }], temperature: 0, max_tokens: 200 });
    this.refCache.set(key, out.content);
    return out.content;
  }

  private pickCanaries(): string[] {
    const pool = [...this.market.canaries];
    const out: string[] = [];
    while (out.length < this.canariesPerCheck && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!);
    return out;
  }

  async check(p: Provider): Promise<CheckResult> {
    const prompts = this.pickCanaries();
    const sims: number[] = [];
    const evidence: { prompt: string; provider: string; reference: string; similarity: number }[] = [];
    let reason = "ok";
    let latencyMs: number | null = null;

    try {
      for (const prompt of prompts) {
        const t0 = Date.now();
        const got = await p.adapter.complete({ messages: [{ role: "user", content: prompt }], temperature: 0, max_tokens: 200 });
        latencyMs = Date.now() - t0;
        p.recordLatency(latencyMs);
        const ref = await this.referenceOutput(p.cfg.model, prompt);
        const s = textSimilarity(got.content, ref);
        sims.push(s);
        evidence.push({ prompt, provider: sha256Hex(got.content), reference: sha256Hex(ref), similarity: s });
      }
    } catch (e) {
      reason = `error: ${(e as Error).message}`;
    }

    sims.sort((a, b) => a - b);
    const median = sims.length ? sims[Math.floor(sims.length / 2)]! : null;
    const passed = reason === "ok" && median !== null && median >= this.threshold;
    if (reason === "ok" && !passed) reason = `output does not match ${p.cfg.model} (similarity ${median?.toFixed(2)} < ${this.threshold})`;

    const slashedUsd = p.applyCheck(passed, this.market.staking.slashBps);
    const evidenceHash = hashJson({ providerId: p.id, model: p.cfg.model, evidence, at: Date.now() });

    let chainTx: string | null = null;
    try {
      chainTx = await this.chain.recordCheck({ providerAuthority: p.keypair.publicKey, passed, evidenceHex: evidenceHash });
    } catch (e) {
      console.error(`[verifier] record_check failed for ${p.id}:`, (e as Error).message);
    }

    const result: CheckResult = { providerId: p.id, passed, reason, similarity: median, latencyMs, evidenceHash, timestamp: Date.now(), slashedUsd, chainTx };
    this.results.push(result);
    const tag = passed ? "PASS" : "FAIL";
    console.log(`[verifier] ${tag} ${p.id} sim=${median?.toFixed(2) ?? "-"} ${passed ? "" : `slashed $${slashedUsd} `}${chainTx ?? ""}`);
    return result;
  }

  async sweep(): Promise<CheckResult[]> {
    const out: CheckResult[] = [];
    for (const p of this.registry.providers.values()) if (p.active) out.push(await this.check(p));
    return out;
  }
}
