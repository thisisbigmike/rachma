/** OpenAI-compatible chat message. */
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  max_tokens?: number;
  temperature?: number;
}

export interface ChatResponse {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: { index: number; message: ChatMessage; finish_reason: string }[];
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

/** Public listing of a provider in the marketplace. */
export interface ProviderListing {
  id: string;
  name: string;
  /** Model the provider claims to serve. */
  model: string;
  /** USD per call. */
  priceUsd: number;
  /** Solana address that receives payment. */
  payTo: string;
  /** ed25519 key that signs receipts (= on-chain provider authority). */
  signer: string;
  stakeUsd: number;
  reputation: number; // 0..1
  checksPassed: number;
  checksFailed: number;
  slashes: number;
  avgLatencyMs: number | null;
  calls: number;
  active: boolean;
}

/** What a provider signs for every call. */
export interface ReceiptBody {
  v: 1;
  id: string;
  providerId: string;
  signer: string;
  model: string;
  requestHash: string;
  responseHash: string;
  promptTokens: number;
  completionTokens: number;
  priceMicroUsd: number;
  /** sha256 of the x402 payment header the client signed (binds receipt to payment). */
  paymentRef: string | null;
  timestamp: number;
}

export interface Receipt extends ReceiptBody {
  /** base58 ed25519 signature over sha256(canonical(body)). */
  signature: string;
}

export interface CheckResult {
  providerId: string;
  passed: boolean;
  reason: string;
  similarity: number | null;
  latencyMs: number | null;
  evidenceHash: string;
  timestamp: number;
  slashedUsd: number;
  chainTx: string | null;
}

export interface RouteQuery {
  model?: string;
  maxPriceUsd?: number;
  minReputation?: number;
}
