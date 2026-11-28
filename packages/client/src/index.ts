import {
  verifyReceipt,
  requestHash,
  responseHash,
  type ChatMessage,
  type ChatResponse,
  type CheckResult,
  type ProviderListing,
  type Receipt,
} from "@rachma/shared";

export interface InferOptions {
  model?: string;
  provider?: string;
  minReputation?: number;
  maxPriceUsd?: number;
  maxTokens?: number;
  temperature?: number;
}

export interface InferResult {
  content: string;
  provider: ProviderListing;
  receipt: Receipt;
  latencyMs: number;
  /** Receipt is signed by the listed provider key and matches what we sent and got back. */
  receiptValid: boolean;
  /** Solana tx of the x402 USDC payment, when paid mode is on. */
  paymentTx: string | null;
}

export interface RachmaClientOptions {
  baseUrl: string;
  /** Base58 Solana secret key. When set, 402 responses are paid automatically in USDC. */
  svmPrivateKey?: string;
}

/** Thin client for agents: discover, route, pay (x402) and check receipts. */
export class RachmaClient {
  private constructor(
    private baseUrl: string,
    private fetchFn: typeof fetch,
    readonly paying: boolean,
    readonly wallet: string | null,
  ) {}

  static async create(opts: RachmaClientOptions): Promise<RachmaClient> {
    const baseUrl = opts.baseUrl.replace(/\/$/, "");
    if (!opts.svmPrivateKey) return new RachmaClient(baseUrl, fetch, false, null);
    const { createKeyPairSignerFromBytes } = await import("@solana/kit");
    const { base58 } = await import("@scure/base");
    const { toClientSvmSigner } = await import("@x402/svm");
    const { registerExactSvmScheme } = await import("@x402/svm/exact/client");
    const { x402Client } = await import("@x402/core/client");
    const { wrapFetchWithPayment } = await import("@x402/fetch");
    const keypair = await createKeyPairSignerFromBytes(base58.decode(opts.svmPrivateKey));
    const client = registerExactSvmScheme(new x402Client(), { signer: toClientSvmSigner(keypair) });
    return new RachmaClient(baseUrl, wrapFetchWithPayment(fetch, client), true, keypair.address);
  }

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, init);
    if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  providers() {
    return this.json<{ providers: ProviderListing[] }>("/v1/providers").then((r) => r.providers);
  }

  route(q: { model?: string; minReputation?: number; maxPriceUsd?: number }) {
    const p = new URLSearchParams();
    if (q.model) p.set("model", q.model);
    if (q.minReputation !== undefined) p.set("min_reputation", String(q.minReputation));
    if (q.maxPriceUsd !== undefined) p.set("max_price_usd", String(q.maxPriceUsd));
    return this.json<{ pick: ProviderListing | null; candidates: ProviderListing[]; excluded: { id: string; reason: string }[] }>(`/v1/route?${p}`);
  }

  checks() {
    return this.json<{ checks: CheckResult[] }>("/v1/checks").then((r) => r.checks);
  }

  receipt(id: string) {
    return this.json<{ receipt: Receipt; signatureValid: boolean; inclusion: { root: string; proof: string[]; chainTx: string | null } | null }>(`/v1/receipts/${id}`);
  }

  async infer(messages: ChatMessage[] | string, o: InferOptions = {}): Promise<InferResult> {
    const msgs: ChatMessage[] = typeof messages === "string" ? [{ role: "user", content: messages }] : messages;
    const body = {
      model: o.model,
      messages: msgs,
      max_tokens: o.maxTokens,
      temperature: o.temperature,
      rachma: { provider: o.provider, min_reputation: o.minReputation, max_price_usd: o.maxPriceUsd },
    };
    const path = o.provider ? `/v1/providers/${o.provider}/chat/completions` : "/v1/chat/completions";
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 402) throw new Error("402 Payment Required — set SVM_PRIVATE_KEY (a wallet with devnet USDC) to pay");
    if (!res.ok) throw new Error(`inference failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as ChatResponse & { rachma: { provider: ProviderListing; receipt: Receipt; latencyMs: number } };
    const content = data.choices[0]?.message.content ?? "";
    const { receipt, provider } = data.rachma;

    // Don't trust the gateway: check the provider's signature and that the hashes match this exchange.
    const receiptValid =
      verifyReceipt(receipt) &&
      receipt.signer === provider.signer &&
      receipt.requestHash === requestHash(body) &&
      receipt.responseHash === responseHash(content);

    let paymentTx: string | null = null;
    const payResp = res.headers.get("PAYMENT-RESPONSE") ?? res.headers.get("X-PAYMENT-RESPONSE");
    if (payResp) {
      try {
        const { decodePaymentResponseHeader } = await import("@x402/fetch");
        paymentTx = (decodePaymentResponseHeader(payResp) as { transaction?: string }).transaction ?? null;
      } catch {
        /* ignore */
      }
    }
    return { content, provider, receipt, latencyMs: data.rachma.latencyMs, receiptValid, paymentTx };
  }
}

export type { ProviderListing, Receipt, CheckResult } from "@rachma/shared";
