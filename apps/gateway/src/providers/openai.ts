import type { CompletionInput, CompletionOutput, UpstreamAdapter } from "./types.ts";

/** Any OpenAI-compatible endpoint: OpenRouter, Groq, Together, Ollama, vLLM… */
export class OpenAICompatibleAdapter implements UpstreamAdapter {
  constructor(
    private baseUrl: string,
    private model: string,
    private apiKey?: string,
    private timeoutMs = 60_000,
  ) {}

  async complete(input: CompletionInput): Promise<CompletionOutput> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.model,
        messages: input.messages,
        max_tokens: input.max_tokens ?? 512,
        temperature: input.temperature ?? 0.7,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`upstream ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content ?? "";
    return {
      content,
      promptTokens: data.usage?.prompt_tokens ?? 0,
      completionTokens: data.usage?.completion_tokens ?? 0,
      upstreamModel: data.model ?? this.model,
    };
  }
}
