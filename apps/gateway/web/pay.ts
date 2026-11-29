/**
 * Browser bundle (built to public/static/pay.js as window.RachmaPay): pays Rachma's x402 402s
 * from the user's Solana wallet.
 *
 * x402's exact scheme builds a USDC transfer whose fee payer is the facilitator, then asks the
 * agent's signer for a partial signature. Two kinds of wallet can give it:
 *   - a Wallet Standard wallet, which signs wire-format transaction bytes (`signTransactionBytes`);
 *   - an older injected provider, which signs a web3.js VersionedTransaction (`signTransaction`).
 * Either way, only the wallet's own signature is handed back.
 */
import { getTransactionDecoder, getTransactionEncoder, type Address, type SignatureBytes, type Transaction } from "@solana/kit";
import { VersionedTransaction } from "@solana/web3.js";
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
import { toClientSvmSigner } from "@x402/svm";
import { ExactSvmScheme } from "@x402/svm/exact/client";

/** A Wallet Standard wallet: signs a wire-format transaction and returns it signed. */
export interface BytesWallet {
  address: string;
  signTransactionBytes(wire: Uint8Array): Promise<Uint8Array>;
}

/** An injected provider (window.phantom.solana and the like). */
export interface InjectedWallet {
  publicKey: { toBase58(): string } | null;
  signTransaction(tx: VersionedTransaction): Promise<VersionedTransaction>;
}

export function walletSigner(wallet: BytesWallet | InjectedWallet) {
  const address = ("signTransactionBytes" in wallet ? wallet.address : wallet.publicKey?.toBase58()) as Address | undefined;
  if (!address) throw new Error("connect the wallet first");
  const encoder = getTransactionEncoder();
  const decoder = getTransactionDecoder();
  return {
    address,
    async signTransactions(transactions: readonly Transaction[]) {
      const out: Record<Address, SignatureBytes>[] = [];
      for (const tx of transactions) {
        const wire = new Uint8Array(encoder.encode(tx));
        let sig: Uint8Array | null | undefined;
        if ("signTransactionBytes" in wallet) {
          sig = decoder.decode(await wallet.signTransactionBytes(wire)).signatures[address];
        } else {
          const signed = await wallet.signTransaction(VersionedTransaction.deserialize(wire));
          const i = signed.message.staticAccountKeys.findIndex((k) => k.toBase58() === address);
          sig = i >= 0 ? signed.signatures[i] : undefined;
        }
        if (!sig || sig.every((b) => b === 0)) throw new Error("the wallet did not sign the payment");
        out.push({ [address]: sig as SignatureBytes } as Record<Address, SignatureBytes>);
      }
      return out;
    },
  };
}

/** fetch that pays any x402 402 from the wallet, then retries the request. */
export function payingFetch(wallet: BytesWallet | InjectedWallet): typeof fetch {
  // v0 transactions only: browser wallets (and web3.js) can't sign the newer v1 format yet.
  const scheme = new ExactSvmScheme(toClientSvmSigner(walletSigner(wallet) as never), { transactionVersions: [0] } as never);
  return wrapFetchWithPayment(fetch, new x402Client().register("solana:*", scheme));
}

/** The settled payment's transaction signature from a paid response, if any. */
export function paymentTx(res: Response): string | null {
  const h = res.headers.get("PAYMENT-RESPONSE") ?? res.headers.get("X-PAYMENT-RESPONSE");
  if (!h) return null;
  try {
    return (decodePaymentResponseHeader(h) as { transaction?: string }).transaction || null;
  } catch {
    return null;
  }
}
