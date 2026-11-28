import { sha256 } from "./crypto.ts";

/**
 * Sorted-pair Merkle tree over hex leaves (same convention as OpenZeppelin):
 * parent = sha256(min(a,b) || max(a,b)). Odd node is carried up unchanged.
 */
function hashPair(a: Buffer, b: Buffer): Buffer {
  const [x, y] = Buffer.compare(a, b) <= 0 ? [a, b] : [b, a];
  return Buffer.from(sha256(Buffer.concat([x, y])));
}

export function merkleRoot(leavesHex: string[]): string {
  if (leavesHex.length === 0) return "0".repeat(64);
  let level: Buffer[] = leavesHex.map((h) => Buffer.from(h, "hex"));
  while (level.length > 1) {
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const a = level[i]!;
      const b = level[i + 1];
      next.push(b ? hashPair(a, b) : a);
    }
    level = next;
  }
  return level[0]!.toString("hex");
}

export function merkleProof(leavesHex: string[], index: number): string[] {
  if (index < 0 || index >= leavesHex.length) throw new Error("leaf index out of range");
  const proof: string[] = [];
  let level: Buffer[] = leavesHex.map((h) => Buffer.from(h, "hex"));
  let idx = index;
  while (level.length > 1) {
    const sibling = idx % 2 === 0 ? level[idx + 1] : level[idx - 1];
    if (sibling) proof.push(sibling.toString("hex"));
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const a = level[i]!;
      const b = level[i + 1];
      next.push(b ? hashPair(a, b) : a);
    }
    level = next;
    idx = Math.floor(idx / 2);
  }
  return proof;
}

export function verifyMerkleProof(leafHex: string, proof: string[], rootHex: string): boolean {
  let node: Buffer = Buffer.from(leafHex, "hex");
  for (const p of proof) node = hashPair(node, Buffer.from(p, "hex"));
  return node.toString("hex") === rootHex;
}
