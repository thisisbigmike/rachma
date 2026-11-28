/**
 * x402 facilitator client that never double-settles a payment.
 *
 * When the facilitator answers `settlement_pending` (transfer broadcast, not yet confirmed), the x402
 * SDK calls `settle` again with the same payload. The hosted x402.org facilitator re-simulates that
 * retry instead of matching it to the pending transfer, gets "AlreadyProcessed", and the gateway
 * answers 402 although the agent has already paid. Here a pending settlement is confirmed on-chain
 * instead, so the SDK never retries.
 *
 * SOLANA_RPC_URL must be on the same cluster as X402_NETWORK.
 */
import { Connection } from "@solana/web3.js";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { PaymentPayload, PaymentRequirements, SettleResponse } from "@x402/core/types";
import { config } from "./config.ts";

const PENDING = "settlement_pending";
const CONFIRM_TIMEOUT_MS = 30_000;
const POLL_MS = 1_000;

export class ConfirmingFacilitatorClient extends HTTPFacilitatorClient {
  private connection = new Connection(config.chain.rpcUrl, "confirmed");

  override async settle(payload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse> {
    let res: SettleResponse;
    try {
      res = await super.settle(payload, requirements);
    } catch (e) {
      const err = e as Partial<SettleResponse>;
      if (err.errorReason !== PENDING || !err.transaction) throw e;
      res = { success: false, errorReason: PENDING, payer: err.payer, transaction: err.transaction, network: requirements.network };
    }
    if (res.success || res.errorReason !== PENDING || !res.transaction) return res;
    if (!(await this.confirmed(res.transaction))) return res;
    console.log(`[x402] pending settlement confirmed on-chain ${res.transaction}`);
    return { ...res, success: true, errorReason: undefined, errorMessage: undefined };
  }

  private async confirmed(signature: string): Promise<boolean> {
    for (const deadline = Date.now() + CONFIRM_TIMEOUT_MS; Date.now() < deadline; await new Promise((r) => setTimeout(r, POLL_MS))) {
      const status = (await this.connection.getSignatureStatuses([signature])).value[0];
      if (status?.err) return false;
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return true;
    }
    return false;
  }
}
