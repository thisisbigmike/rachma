/**
 * Rachma MCP server (stdio). Lets any MCP agent discover, compare, pay for and verify inference.
 *
 *   claude mcp add -s user rachma -- /path/to/rachma/apps/mcp/bin/rachma-mcp
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { RachmaClient } from "@rachma/client";

const client = await RachmaClient.create({
  baseUrl: process.env.RACHMA_GATEWAY_URL ?? "http://localhost:8402",
  svmPrivateKey: process.env.SVM_PRIVATE_KEY || undefined,
});

const server = new McpServer({ name: "rachma", version: "0.1.0" });
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });

server.registerTool(
  "list_providers",
  {
    description: "List inference providers on Rachma with model, price per call (USD), reputation (0-1 from spot-checks), stake and latency.",
    inputSchema: { model: z.string().optional().describe("Only providers serving this model, e.g. llama-3.3-70b") },
  },
  async ({ model }) => {
    const all = await client.providers();
    return text(all.filter((p) => !model || p.model === model));
  },
);

server.registerTool(
  "compare",
  {
    description: "Pick the cheapest provider for a model that meets a minimum reputation and max price. Shows who was excluded and why.",
    inputSchema: {
      model: z.string().describe("Model name, e.g. llama-3.3-70b"),
      min_reputation: z.number().min(0).max(1).default(0.9),
      max_price_usd: z.number().positive().optional(),
    },
  },
  async ({ model, min_reputation, max_price_usd }) => text(await client.route({ model, minReputation: min_reputation, maxPriceUsd: max_price_usd })),
);

server.registerTool(
  "infer",
  {
    description:
      "Run a chat completion through Rachma. Routes to the cheapest provider above min_reputation, pays per call in USDC on Solana (x402) when a wallet is configured, and returns the answer with a provider-signed receipt that is checked locally.",
    inputSchema: {
      prompt: z.string().describe("User prompt"),
      system: z.string().optional(),
      model: z.string().default("llama-3.3-70b"),
      min_reputation: z.number().min(0).max(1).default(0.9),
      max_price_usd: z.number().positive().optional(),
      provider: z.string().optional().describe("Force a specific provider id"),
      max_tokens: z.number().int().positive().optional(),
    },
  },
  async (a) => {
    const messages = [...(a.system ? [{ role: "system" as const, content: a.system }] : []), { role: "user" as const, content: a.prompt }];
    const r = await client.infer(messages, {
      model: a.model,
      minReputation: a.min_reputation,
      maxPriceUsd: a.max_price_usd,
      provider: a.provider,
      maxTokens: a.max_tokens,
    });
    return text({
      answer: r.content,
      provider: { id: r.provider.id, name: r.provider.name, priceUsd: r.provider.priceUsd, reputation: r.provider.reputation },
      receipt: { id: r.receipt.id, signer: r.receipt.signer, valid: r.receiptValid },
      paymentTx: r.paymentTx,
      latencyMs: r.latencyMs,
    });
  },
);

server.registerTool(
  "get_receipt",
  {
    description: "Fetch a receipt, check its provider signature, and get its Merkle inclusion proof and on-chain batch tx once posted.",
    inputSchema: { receipt_id: z.string() },
  },
  async ({ receipt_id }) => text(await client.receipt(receipt_id)),
);

server.registerTool(
  "recent_checks",
  { description: "Latest verifier spot-checks: pass/fail, similarity to the reference model, USDC slashed, evidence hash, tx." },
  async () => text((await client.checks()).slice(0, 20)),
);

await server.connect(new StdioServerTransport());
console.error(`rachma MCP ready (${client.paying ? `paying from ${client.wallet}` : "free mode, no wallet"})`);
