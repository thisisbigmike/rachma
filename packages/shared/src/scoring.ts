/**
 * Reputation in basis points. Mirrors `compute_reputation` in programs/rachma.
 * - No checks yet: 5000 (neutral, 50%).
 * - Otherwise passed / (passed + 3 * failed): one failure costs as much as three passes earn.
 */
export function reputationBps(passed: number, failed: number): number {
  if (passed + failed === 0) return 5000;
  return Math.floor((passed * 10000) / (passed + 3 * failed));
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function shingles(text: string): Set<string> {
  const t = tokens(text);
  const out = new Set<string>(t);
  for (let i = 0; i < t.length - 1; i++) out.add(`${t[i]} ${t[i + 1]}`);
  return out;
}

/**
 * Jaccard similarity over word unigrams + bigrams (0..1).
 * At temperature 0 the same model gives near-identical output; a different model does not.
 */
export function textSimilarity(a: string, b: string): number {
  const A = shingles(a);
  const B = shingles(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}
