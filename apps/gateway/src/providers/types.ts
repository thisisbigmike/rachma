import type { ChatMessage } from "@rachma/shared";

export interface CompletionInput {
  messages: ChatMessage[];
  max_tokens?: number;
  temperature?: number;
}

export interface CompletionOutput {
  content: string;
  promptTokens: number;
  completionTokens: number;
  /** Model name reported by the upstream, if any. */
  upstreamModel: string;
}

export interface UpstreamAdapter {
  complete(input: CompletionInput): Promise<CompletionOutput>;
}
