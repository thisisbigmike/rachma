import { createHash } from "node:crypto";
import type { CompletionInput, CompletionOutput, UpstreamAdapter } from "./types.ts";

const VOCAB = (
  "solana agent receipt stake ledger verify model provider token latency signal " +
  "settle escrow proof market price route light blue scatter wave atmosphere " +
  "program address seed account derive vault lagos traffic morning horn sun " +
  "multiply result answer seventeen twenty three three hundred ninety one because"
).split(" ");

/**
 * Offline stand-in for a model. Output is a deterministic function of (model, prompt[, temperature]):
 * same model → same text at temperature 0, different model → different text.
 * That is enough to exercise routing, payments, receipts and the verifier with no API keys.
 */
export class MockAdapter implements UpstreamAdapter {
  constructor(
    private model: string,
    private latencyMs: [number, number] = [120, 450],
  ) {}

  async complete(input: CompletionInput): Promise<CompletionOutput> {
    const prompt = input.messages.map((m) => `${m.role}:${m.content}`).join("\n");
    const temp = input.temperature ?? 0.7;
    const salt = temp === 0 ? "" : String(Math.random());
    const words: string[] = [];
    const n = Math.min(input.max_tokens ?? 60, 60);
    let h = createHash("sha256").update(`${this.model}|${prompt}|${salt}`).digest();
    for (let i = 0; i < n; i++) {
      if (i % 32 === 0 && i > 0) h = createHash("sha256").update(h).digest();
      words.push(VOCAB[h[i % 32]! % VOCAB.length]!);
    }
    const [lo, hi] = this.latencyMs;
    await new Promise((r) => setTimeout(r, lo + Math.random() * (hi - lo)));
    const content = `${words.join(" ")}.`;
    return {
      content,
      promptTokens: Math.ceil(prompt.length / 4),
      completionTokens: n,
      upstreamModel: this.model,
    };
  }
}
