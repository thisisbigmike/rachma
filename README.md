![Rachma: verified inference for AI agents, settled on Solana](docs/banner.png)

# Rachma

**Demo video (84 s):** https://youtu.be/xz3DBQS6nSg

**Live on Solana devnet**, from the run shown in the video:

| What | Link |
|---|---|
| Rachma program | [`3kHxAhhmrL6bTswaCnzBvmSDHSFqg7WDbMjDNp2og3R4`](https://explorer.solana.com/address/3kHxAhhmrL6bTswaCnzBvmSDHSFqg7WDbMjDNp2og3R4?cluster=devnet) |
| Slash: BudgetLlama fails a spot-check, 1 USDC moves from its stake vault to the treasury | [`5u9DXmnK…YooG`](https://explorer.solana.com/tx/5u9DXmnKY4zBBfmtgEGuEJzE4sDKw4dVpfsW8FarJdTcrvi7rnc7szUoaCUkVHLkkBNvhiCen1Jr9AfKqvDRYooG?cluster=devnet) |
| x402 payment: an agent pays Kora $0.003 in USDC for one call | [`5EZN1Hng…pqWk`](https://explorer.solana.com/tx/5EZN1HngW85DFxkSqs1NpQNAN7YvcoPGYzoodpL6mWp3Vh6ioo3wG52a2sWZ8kppMsFqsY2Hi7biT56kgUivqpWk?cluster=devnet) |
| Receipts: Merkle root of 6 calls posted with `post_receipts` | [`3HCKvQXa…6vtY`](https://explorer.solana.com/tx/3HCKvQXawaRX4cU74msw5PSbpXtNdeqNxPQioAzZnegqpSYNQkShCFxJWyWNy2xcRZZAM25qrHxXqYeSGs2h6vtY?cluster=devnet) |

**Inference you can verify.** An open marketplace where AI agents discover, compare, pay for and verify model inference. Payments run per call in USDC over x402, and stake, receipts and reputation are settled on Solana.

- **Discover and compare:** providers list a model, a price per call and USDC stake. The router picks the cheapest one that meets the agent's minimum reputation and maximum price.
- **Pay per call:** x402 on Solana. Each request pays the provider's wallet directly in USDC, with no accounts and no API keys.
- **Signed receipts:** every response comes with a receipt signed by the provider's ed25519 key, covering the request hash, response hash, model, tokens, price and payment reference. Agents check it locally.
- **On-chain anchoring:** receipts are batched into a Merkle root per provider and posted on-chain with `post_receipts`. Anyone can prove a receipt was included.
- **Spot-checks and slashing:** the verifier sends canary prompts at temperature 0 to each provider and to a trusted reference for the model it claims. A mismatch counts as a failed check: `record_check` slashes 20% of the stake to the treasury and reputation drops.

> Solana does not verify model execution. Rachma's verifier does. Solana holds the stake, records the result, moves the slashed funds and keeps the receipt roots.

Built for the Solana Foundation RFS *"An open marketplace for AI inference"* and YC's *"Software for Agents"*.

---

## Built during the hackathon

All of Rachma was built during the hackathon, starting on 2026-11-28. None of it existed before kickoff. The first day's work went into git as one commit, which is why the history starts with a large initial commit.

| Date | Work | Commit |
|---|---|---|
| 2026-11-28 | Gateway (OpenAI-compatible API, x402 paywall, router, signed receipts, Merkle batching, spot-check verifier), dashboard, MCP server and demo agent, Anchor program | [`f4921ad`](https://github.com/thisisbigmike/rachma/commit/f4921ad) |
| 2026-11-28 | Paid mode on devnet: fixed x402 double-settling, which had charged agents and returned a 402; program built with Anchor 0.32.1 and given its own ID | [`aa67b3b`](https://github.com/thisisbigmike/rachma/commit/aa67b3b) |
| 2026-11-28 | Program deployed to devnet, config initialized, three providers registered with USDC stake, full demo run with on-chain checks and real payments | [`49d9368`](https://github.com/thisisbigmike/rachma/commit/49d9368) |
| 2026-11-29 | Demo video, logo, banner and devnet evidence links | [`6256e02`](https://github.com/thisisbigmike/rachma/commit/6256e02) |
| 2026-11-29 | New web app from the Stitch design: landing page, Market, Verification, Receipts (with Merkle proof view), Provider, Playground, Connect agent | [`29717d4`](https://github.com/thisisbigmike/rachma/commit/29717d4) |
| 2026-11-29 | Wallet sign-in and sign-up, paying from the browser over x402, My account, Provider console, saved Playground history, live landing page | [`95a8308`](https://github.com/thisisbigmike/rachma/commit/95a8308) |

The devnet transactions linked above carry their own on-chain timestamps.

## Layout

```
apps/gateway        Hono gateway: OpenAI-compatible API, x402 paywall, router, receipts, verifier, web app (landing at /, app at /app)
apps/mcp            MCP server (agents use Rachma as tools) + scripted demo for the pitch video
packages/shared     receipts, Merkle tree, reputation, similarity — shared by gateway and clients
packages/client     RachmaClient: discover, route, pay (x402), check receipts
programs/rachma     Anchor program: config, provider registry, stake vault, receipt roots, checks + slashing
```

## Quick start (local, no keys, no USDC)

```bash
pnpm install
cp .env.example .env
pnpm dev          # gateway on http://localhost:8402 — landing page at /, the app at /app
pnpm demo         # in a second terminal: the full agent story
```

The default market has three mock providers that run offline:

| Provider | Price | Behaviour |
|---|---|---|
| Atlas Compute | $0.004 | honest `llama-3.3-70b` |
| Kora GPU | $0.003 | honest `llama-3.3-70b` |
| **BudgetLlama** | **$0.001** | claims `llama-3.3-70b`, actually serves `llama-3.1-8b` |

`pnpm demo` shows the market, runs a spot-check (BudgetLlama fails with similarity 0.15 and loses $1 of its $5 devnet stake), routes at a minimum reputation of 90% (BudgetLlama is excluded, Kora is picked), spends a $0.02 budget while checking every receipt signature, then posts the Merkle root and proves one receipt's inclusion.

## API

OpenAI-compatible. Rachma-specific options go in a `rachma` field in the request body.

```bash
# auto-route: cheapest provider at >= 90% reputation
curl -X POST localhost:8402/v1/chat/completions -H 'content-type: application/json' -d '{
  "model": "llama-3.3-70b",
  "messages": [{"role":"user","content":"hello"}],
  "rachma": { "min_reputation": 0.9, "max_price_usd": 0.01 }
}'
```

| Method | Path | |
|---|---|---|
| GET | `/v1/providers` | listings with price, reputation, stake, latency |
| GET | `/v1/route?model=&min_reputation=&max_price_usd=` | the pick, plus who was excluded and why |
| POST | `/v1/chat/completions` | auto-routed, paid |
| POST | `/v1/providers/:id/chat/completions` | a specific provider, paid |
| GET | `/v1/receipts/:id` | receipt, signature check, Merkle proof, batch tx |
| POST | `/v1/receipts/verify` | verify any receipt (and proof against a root) |
| GET | `/v1/checks` | spot-check history |
| POST | `/admin/verify`, `/admin/flush` | demo controls: run checks now, post batches now |

Responses carry `rachma.receipt`, plus `X-Rachma-Receipt-Id` and `X-Rachma-Provider` headers.

## MCP (agents)

```bash
claude mcp add rachma -- pnpm --dir /path/to/rachma mcp
```

Tools: `list_providers`, `compare`, `infer`, `get_receipt`, `recent_checks`. Set `SVM_PRIVATE_KEY` in `.env` and the MCP pays automatically whenever the gateway returns a 402.

## Paid mode (x402 USDC, devnet)

```bash
pnpm keys                     # creates keys/operator, keys/agent, keys/<provider>; prints SVM_PRIVATE_KEY for the agent
# fund: devnet SOL for the operator (solana airdrop 2 <addr> --url devnet, or https://faucet.solana.com)
#       devnet USDC for the agent from https://faucet.circle.com
pnpm devnet                   # shows balances; creates each provider's USDC account (re-runnable)
```

Providers need a USDC token account before they can be paid. The x402 client transfers into the `payTo`'s associated token account but doesn't create it. `pnpm devnet` creates them, with the operator paying the rent.

Then set the following in `.env`:

```
X402_ENABLED=true
SVM_PRIVATE_KEY=<from pnpm keys>
```

Each call now returns `402 Payment Required` with that provider's own price and `payTo`. The client signs a USDC transfer, the facilitator settles it on devnet, and `paymentTx` comes back with the result. The receipt's `paymentRef` is the sha256 of the payment header, which binds the receipt to the payment.

Sometimes the facilitator answers `settlement_pending`. The x402 SDK then calls `settle` again, and the hosted x402.org facilitator rejects that second call with `AlreadyProcessed`, even though the transfer already landed. The agent pays and gets a 402. To prevent this, the gateway uses its own facilitator client (`apps/gateway/src/facilitator.ts`), which confirms a pending transfer on-chain itself instead of letting the SDK retry. So `SOLANA_RPC_URL` must be on the same cluster as `X402_NETWORK`.

## On-chain (Anchor, devnet)

Deployed on devnet: [`3kHxAhhmrL6bTswaCnzBvmSDHSFqg7WDbMjDNp2og3R4`](https://explorer.solana.com/address/3kHxAhhmrL6bTswaCnzBvmSDHSFqg7WDbMjDNp2og3R4?cluster=devnet). The config is initialized with a minimum stake of $2 and a 20% slash, and the three demo providers are registered with $5 of devnet USDC stake each. Only the operator key that deployed it can record checks, so to run the gateway in anchor mode yourself, deploy your own copy:

```bash
anchor build && anchor keys sync      # sets your own program ID in lib.rs + Anchor.toml
anchor deploy --provider.cluster devnet
# copy the program ID into RACHMA_PROGRAM_ID, set CHAIN_MODE=anchor
pnpm --filter @rachma/gateway register   # initialize config + register & stake each provider
pnpm dev
```

Anchor 0.32.1 builds with platform-tools v1.51.1, which ships Rust 1.84. Edition-2024 crates don't build with it. `programs/rachma/Cargo.toml` therefore sets `rust-version = "1.84"`, and `Cargo.lock` pins `blake3` to 1.8.2, because newer releases pull in `digest 0.11`. A plain `cargo update` will break the build. Update the lockfile like this instead:

```bash
CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback cargo update
CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback cargo update -p blake3 --precise 1.8.2
```

| Instruction | Who | What |
|---|---|---|
| `initialize` | admin | config: verifier key, USDC mint, treasury, min stake, slash % |
| `register_provider` | provider | creates the provider PDA and stakes USDC into a vault PDA |
| `update_listing`, `add_stake` | provider | change the price, top up the stake (reactivates the provider) |
| `post_receipts` | verifier | anchors a receipt batch's Merkle root, call count and volume |
| `record_check` | verifier | records pass/fail and an evidence hash; a failure slashes stake to the treasury |

PDAs: `["config"]`, `["provider", authority]`, `["vault", provider]`. Reputation is `passed / (passed + 3·failed)` in basis points, starting at 50%. The same formula is in `packages/shared/src/scoring.ts`.

## Web app and accounts

`pnpm dev` serves the landing page at `/` and the app at `/app`, with these pages: Market, Verification, Receipts, Playground, Connect agent, My account and Provider console. Every number comes from the gateway API; nothing on the pages is hard-coded.

**Sign in with a Solana wallet** (Phantom, Solflare or Backpack). The gateway sends a one-time message (Sign-In With Solana format, valid 5 minutes, single use). The wallet signs it, and the gateway checks the ed25519 signature and sets an HttpOnly session cookie for 7 days. There are no passwords. The first sign-in asks for a display name and a role. That is sign-up.

Signed in, you can:

- **Pay from the browser.** In paid mode, Playground calls are paid in devnet USDC from your wallet over x402. The facilitator pays the network fee. Payments use v0 transactions, which wallets can sign. The payment code is `apps/gateway/web/pay.ts`, which `pnpm --filter @rachma/gateway build:web` bundles into `public/static/pay.js`. `dev` and `start` run that build first.
- **See your account.** Your calls, the receipt for each and the x402 payment transaction behind it, and your total spend.
- **Use the provider console.** If your wallet is a provider's signer or `payTo`, you see its stake, reputation, checks and earnings. Otherwise you can request a listing; operators see all requests.
- **Keep your Playground history.** It is stored per account on the server, not just in the browser tab.

Accounts live in a local SQLite file, `apps/gateway/data/rachma.db`, using Node's built-in `node:sqlite`. Set `RACHMA_DB_PATH` to move it, or to `:memory:` for throwaway runs. The API is documented at the top of `apps/gateway/src/accounts.ts`.

## Real providers

Set `enabled: true` in `apps/gateway/providers.json` for `openrouter-llama`, `groq-llama` or `local-ollama`, add the API key to `.env`, and point `references` at a trusted endpoint for each model. Real models aren't perfectly deterministic at temperature 0, even across honest hosts, so tune `VERIFY_SIMILARITY_THRESHOLD` on real traffic before slashing anyone.

## Honest limits of this MVP

- In this MVP, the gateway holds the providers' signing keys (`keys/<id>.json`). In production, each provider runs its own node, signs its own receipts and holds its own key.
- Canaries go straight to the provider adapter. In production they must go through the provider's public endpoint and be indistinguishable from real traffic.
- Output similarity is a heuristic. Stronger options are logprob fingerprints, TEE attestations (for example via the Solana Attestation Service) and zk proofs for small models.
- State (receipts, checks) is held in memory. Add a database before mainnet, and lock down `/admin/*`.
- Payments go straight to the provider. Escrow-until-receipt is the next step.

## Roadmap

1. Self-serve provider onboarding: approve a listing request and run `register_provider` (stake) from the provider's own wallet in the browser
2. x402 `upto` / batch-settlement schemes, so payment is per token rather than per call
3. Provider self-registration and permissionless listing, with on-chain stake as the gate
4. Dispute flow: agents submit a bad receipt as evidence, and a challenge triggers a check
5. Signed model attestations from TEEs
