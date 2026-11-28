import { createHash } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";

/** Deterministic JSON: object keys sorted, no whitespace. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
}

export function sha256(data: string | Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(data).digest());
}

export function sha256Hex(data: string | Uint8Array): string {
  return Buffer.from(sha256(data)).toString("hex");
}

export function hashJson(value: unknown): string {
  return sha256Hex(canonical(value));
}

export interface SignerKeypair {
  publicKey: string; // base58
  secretKey: Uint8Array; // 64 bytes (Solana format)
}

/** Load from a Solana CLI keypair (64-byte array). */
export function keypairFromSecret(secret: Uint8Array): SignerKeypair {
  const kp = nacl.sign.keyPair.fromSecretKey(secret);
  return { publicKey: bs58.encode(kp.publicKey), secretKey: kp.secretKey };
}

export function generateKeypair(): SignerKeypair {
  const kp = nacl.sign.keyPair();
  return { publicKey: bs58.encode(kp.publicKey), secretKey: kp.secretKey };
}

export function signBytes(message: Uint8Array, kp: SignerKeypair): string {
  return bs58.encode(nacl.sign.detached(message, kp.secretKey));
}

export function verifyBytes(message: Uint8Array, signature: string, publicKey: string): boolean {
  try {
    return nacl.sign.detached.verify(message, bs58.decode(signature), bs58.decode(publicKey));
  } catch {
    return false;
  }
}

export { bs58 };
