import { resolve } from "node:path";
import { reputationBps, type ProviderListing, type RouteQuery, type SignerKeypair } from "@rachma/shared";
import { REPO_ROOT, fromGateway, type MarketConfig, type ProviderConfig, type UpstreamConfig } from "./config.ts";
import { loadOrCreateKeypair } from "./keys.ts";
import { MockAdapter } from "./providers/mock.ts";
import { OpenAICompatibleAdapter } from "./providers/openai.ts";
import type { UpstreamAdapter } from "./providers/types.ts";

export function buildAdapter(up: UpstreamConfig, model: string): UpstreamAdapter {
  if (up.kind === "mock") return new MockAdapter(model);
  if (!up.baseUrl) throw new Error(`baseUrl required for openai provider (${model})`);
  // Trim: a pasted key can carry a stray newline or carriage return.
  const key = up.apiKeyEnv ? process.env[up.apiKeyEnv]?.trim() || undefined : undefined;
  if (up.apiKeyEnv && !key) throw new Error(`missing ${up.apiKeyEnv} in .env`);
  return new OpenAICompatibleAdapter(up.baseUrl, up.upstreamModel ?? model, key);
}

export class Provider {
  readonly adapter: UpstreamAdapter;
  readonly keypair: SignerKeypair;
  stakeUsd: number;
  checksPassed = 0;
  checksFailed = 0;
  slashes = 0;
  calls = 0;
  active = true;
  private latencies: number[] = [];

  constructor(
    readonly cfg: ProviderConfig,
    private minStakeUsd: number,
  ) {
    // A cheater serves a different model than it lists. Only used for the demo.
    this.adapter = buildAdapter(cfg, cfg.cheat?.servesModel ?? cfg.model);
    const path = cfg.keypair ? fromGateway(cfg.keypair) : resolve(REPO_ROOT, "keys", `${cfg.id}.json`);
    this.keypair = loadOrCreateKeypair(path).kp;
    this.stakeUsd = cfg.stakeUsd;
  }

  get id() {
    return this.cfg.id;
  }

  get reputation(): number {
    return reputationBps(this.checksPassed, this.checksFailed) / 10000;
  }

  recordLatency(ms: number) {
    this.latencies.push(ms);
    if (this.latencies.length > 50) this.latencies.shift();
  }

  /** Mirror of on-chain `record_check`. Returns USD slashed. */
  applyCheck(passed: boolean, slashBps: number): number {
    if (passed) {
      this.checksPassed++;
      return 0;
    }
    this.checksFailed++;
    this.slashes++;
    const slashed = Math.round(((this.stakeUsd * slashBps) / 10000) * 1e6) / 1e6;
    this.stakeUsd = Math.max(0, this.stakeUsd - slashed);
    if (this.stakeUsd < this.minStakeUsd) this.active = false;
    return slashed;
  }

  listing(): ProviderListing {
    const avg = this.latencies.length
      ? Math.round(this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length)
      : null;
    return {
      id: this.id,
      name: this.cfg.name,
      model: this.cfg.model,
      priceUsd: this.cfg.priceUsd,
      payTo: this.keypair.publicKey,
      signer: this.keypair.publicKey,
      stakeUsd: this.stakeUsd,
      reputation: this.reputation,
      checksPassed: this.checksPassed,
      checksFailed: this.checksFailed,
      slashes: this.slashes,
      avgLatencyMs: avg,
      calls: this.calls,
      active: this.active,
    };
  }
}

export class Registry {
  readonly providers = new Map<string, Provider>();

  constructor(readonly market: MarketConfig) {
    for (const p of market.providers) this.providers.set(p.id, new Provider(p, market.staking.minStakeUsd));
  }

  get(id: string) {
    return this.providers.get(id);
  }

  list(): ProviderListing[] {
    return [...this.providers.values()].map((p) => p.listing());
  }

  /** Cheapest active provider that meets the reputation and price limits; latency breaks ties. */
  route(q: RouteQuery): { pick: ProviderListing | null; candidates: ProviderListing[]; excluded: { id: string; reason: string }[] } {
    const excluded: { id: string; reason: string }[] = [];
    const candidates = this.list().filter((p) => {
      if (q.model && p.model !== q.model) return false;
      if (!p.active) return excluded.push({ id: p.id, reason: "inactive (stake below minimum)" }), false;
      if (q.minReputation !== undefined && p.reputation < q.minReputation)
        return excluded.push({ id: p.id, reason: `reputation ${(p.reputation * 100).toFixed(0)}% < ${(q.minReputation * 100).toFixed(0)}%` }), false;
      if (q.maxPriceUsd !== undefined && p.priceUsd > q.maxPriceUsd)
        return excluded.push({ id: p.id, reason: `price $${p.priceUsd} > max $${q.maxPriceUsd}` }), false;
      return true;
    });
    candidates.sort((a, b) => a.priceUsd - b.priceUsd || (a.avgLatencyMs ?? 1e9) - (b.avgLatencyMs ?? 1e9));
    return { pick: candidates[0] ?? null, candidates, excluded };
  }
}
