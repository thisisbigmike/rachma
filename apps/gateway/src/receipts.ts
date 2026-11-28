import { merkleProof, merkleRoot, receiptLeaf, type Receipt } from "@rachma/shared";
import type { ChainClient } from "./chain.ts";
import type { Registry } from "./registry.ts";

export interface Batch {
  id: string;
  providerId: string;
  root: string;
  receiptIds: string[];
  leaves: string[];
  volumeMicroUsd: number;
  chainTx: string | null;
  error: string | null;
  postedAt: number;
}

/**
 * Keeps signed receipts, groups them per provider into Merkle batches,
 * and posts each batch root on-chain via `post_receipts`.
 */
export class ReceiptStore {
  private receipts = new Map<string, Receipt>();
  private pending = new Map<string, Receipt[]>();
  private batches: Batch[] = [];
  private batchOf = new Map<string, Batch>();

  constructor(
    private chain: ChainClient,
    private registry: Registry,
    private batchSize: number,
  ) {}

  add(r: Receipt) {
    this.receipts.set(r.id, r);
    const q = this.pending.get(r.providerId) ?? [];
    q.push(r);
    this.pending.set(r.providerId, q);
    if (q.length >= this.batchSize) void this.flush(r.providerId);
  }

  get(id: string) {
    return this.receipts.get(id);
  }

  list(providerId?: string, limit = 50): Receipt[] {
    const all = [...this.receipts.values()].filter((r) => !providerId || r.providerId === providerId);
    return all.slice(-limit).reverse();
  }

  listBatches(limit = 50) {
    return this.batches.slice(-limit).reverse();
  }

  /** Inclusion proof once the receipt's batch is posted. */
  proof(id: string) {
    const b = this.batchOf.get(id);
    const r = this.receipts.get(id);
    if (!b || !r) return null;
    const leaf = receiptLeaf(r);
    const idx = b.leaves.indexOf(leaf);
    return { batchId: b.id, root: b.root, leaf, proof: merkleProof(b.leaves, idx), chainTx: b.chainTx };
  }

  async flushAll() {
    await Promise.all([...this.pending.keys()].map((id) => this.flush(id)));
  }

  async flush(providerId: string): Promise<Batch | null> {
    const q = this.pending.get(providerId);
    if (!q?.length) return null;
    this.pending.set(providerId, []);
    const provider = this.registry.get(providerId);
    const leaves = q.map(receiptLeaf);
    const batch: Batch = {
      id: `b_${Date.now().toString(36)}_${providerId}`,
      providerId,
      root: merkleRoot(leaves),
      receiptIds: q.map((r) => r.id),
      leaves,
      volumeMicroUsd: q.reduce((s, r) => s + r.priceMicroUsd, 0),
      chainTx: null,
      error: null,
      postedAt: Date.now(),
    };
    for (const r of q) this.batchOf.set(r.id, batch);
    this.batches.push(batch);
    try {
      batch.chainTx = await this.chain.postReceiptBatch({
        providerAuthority: provider?.keypair.publicKey ?? q[0]!.signer,
        rootHex: batch.root,
        count: q.length,
        volumeMicroUsd: batch.volumeMicroUsd,
      });
    } catch (e) {
      batch.error = (e as Error).message;
      console.error(`[receipts] post_receipts failed for ${providerId}:`, batch.error);
    }
    return batch;
  }
}
