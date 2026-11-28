import { canonical, sha256, sha256Hex, signBytes, verifyBytes, type SignerKeypair } from "./crypto.ts";
import type { Receipt, ReceiptBody } from "./types.ts";

/** The 32-byte digest a provider signs. */
export function receiptDigest(body: ReceiptBody): Uint8Array {
  return sha256(canonical(body));
}

export function signReceipt(body: ReceiptBody, kp: SignerKeypair): Receipt {
  if (body.signer !== kp.publicKey) throw new Error("receipt signer does not match keypair");
  return { ...body, signature: signBytes(receiptDigest(body), kp) };
}

export function verifyReceipt(receipt: Receipt): boolean {
  const { signature, ...body } = receipt;
  return verifyBytes(receiptDigest(body), signature, body.signer);
}

/** Merkle leaf = sha256(digest || signature) so the signature is committed on-chain too. */
export function receiptLeaf(receipt: Receipt): string {
  const { signature, ...body } = receipt;
  return sha256Hex(Buffer.concat([Buffer.from(receiptDigest(body)), Buffer.from(signature)]));
}

/** Hash of exactly what the client sent. */
export function requestHash(req: { messages: unknown; max_tokens?: number; temperature?: number }): string {
  return sha256Hex(
    canonical({ messages: req.messages, max_tokens: req.max_tokens, temperature: req.temperature }),
  );
}

export function responseHash(content: string): string {
  return sha256Hex(content);
}
