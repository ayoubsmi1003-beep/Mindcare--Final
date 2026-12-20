// Retrieval metrics contracts (Recall@k / MRR / nDCG@k / RRF) on toy rankings.
import assert from "node:assert/strict";
import test from "node:test";
import { rappelAtK, mrr, ndcgAtK, fusionRRF } from "./recherche-ab.mjs";

test("rappel/mrr: positions connues, dénominateur = ids or", () => {
  const ranked = ["a", "b", "c", "d"];
  assert.equal(rappelAtK(ranked, ["c"], 5), 1);
  assert.equal(rappelAtK(ranked, ["c"], 2), 0);
  assert.equal(rappelAtK(ranked, ["b", "d"], 4), 1);
  assert.equal(rappelAtK(ranked, ["b", "d"], 2), 0.5);
  assert.ok(Math.abs(mrr(ranked, ["c"]) - 1 / 3) < 1e-9);
  assert.equal(mrr(ranked, ["z"]), 0);
});
test("ndcg@k: classement parfait = 1, gains binaires", () => {
  assert.ok(Math.abs(ndcgAtK(["a", "b", "c"], ["a", "b"], 3) - 1) < 1e-9);
  const v = ndcgAtK(["c", "a", "b"], ["a", "b"], 3); // 1.131/1.631 ≈ 0.69
  assert.ok(v > 0.6 && v < 0.75);
});
test("fusionRRF: l'id présent dans les deux listes remonte", () => {
  const f = fusionRRF([["a", "b", "c"], ["c", "b", "d"]], 60);
  assert.equal(f[0], "c");
  assert.equal(f.length, 4);
});
