import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { generateKeypair, keypairFromSecret, type SignerKeypair } from "@rachma/shared";

/** Load a Solana CLI keypair file, creating one if it does not exist. */
export function loadOrCreateKeypair(path: string): { kp: SignerKeypair; created: boolean } {
  if (existsSync(path)) {
    const bytes = Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]);
    return { kp: keypairFromSecret(bytes), created: false };
  }
  const kp = generateKeypair();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  return { kp, created: true };
}
