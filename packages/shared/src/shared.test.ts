import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateKeypair,
  signReceipt,
  verifyReceipt,
  receiptLeaf,
  merkleRoot,
  merkleProof,
  verifyMerkleProof,
  reputationBps,
  textSimilarity,
  type ReceiptBody,
} from "./index.ts";

function body(signer: string, i = 0): ReceiptBody {
  return {
    v: 1,
    id: `r_${i}`,
    providerId: "p1",
    signer,
    model: "llama-3.3-70b",
    requestHash: "aa",
    responseHash: "bb",
    promptTokens: 10,
    completionTokens: 20,
    priceMicroUsd: 2000,
    paymentRef: null,
    timestamp: 1_700_000_000_000 + i,
  };
}

test("receipt sign / verify / tamper", () => {
  const kp = generateKeypair();
  const r = signReceipt(body(kp.publicKey), kp);
  assert.equal(verifyReceipt(r), true);
  assert.equal(verifyReceipt({ ...r, model: "llama-3.1-8b" }), false);
  assert.equal(verifyReceipt({ ...r, priceMicroUsd: 1 }), false);
});

test("merkle proofs for every leaf, odd counts included", () => {
  const kp = generateKeypair();
  for (const n of [1, 2, 3, 5, 8, 11]) {
    const leaves = Array.from({ length: n }, (_, i) => receiptLeaf(signReceipt(body(kp.publicKey, i), kp)));
    const root = merkleRoot(leaves);
    leaves.forEach((leaf, i) => assert.equal(verifyMerkleProof(leaf, merkleProof(leaves, i), root), true));
    assert.equal(verifyMerkleProof("00".repeat(32), merkleProof(leaves, 0), root), n === 0);
  }
});

test("reputation", () => {
  assert.equal(reputationBps(0, 0), 5000);
  assert.equal(reputationBps(5, 0), 10000);
  assert.equal(reputationBps(3, 1), 5000);
  assert.equal(reputationBps(0, 1), 0);
});

test("similarity", () => {
  assert.equal(textSimilarity("the cat sat", "the cat sat"), 1);
  assert.ok(textSimilarity("the cat sat on the mat", "a dog ran in the park") < 0.2);
});
