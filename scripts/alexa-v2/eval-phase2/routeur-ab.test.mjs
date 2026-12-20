// Router A/B pure contracts: feature building (dense unit x3 + hashed lexical x2 + bias,
// mirroring router.ts scaling) and a small softmax trainer that must learn a separable toy set.
import assert from "node:assert/strict";
import test from "node:test";
import { construireFeatures, entrainerSoftmax, predireSoftmax } from "./routeur-ab.mjs";

test("features: taille dense+lexical+biais, dense normalisé, lexical présent", () => {
  const x = construireFeatures([2, 0, 0], "bonjour monde", { dims: 3, lexical: 16 });
  assert.equal(x.length, 3 + 16 + 1);
  assert.ok(Math.abs(x[0] - 3) < 1e-6); // vecteur unitaire * 3
  assert.equal(x[x.length - 1], 1);
  assert.ok(x.slice(3, 19).some((v) => v > 0));
});

test("softmax: apprend un jouet séparable (2 classes, 200 époques)", () => {
  const X = [[3, 0, 1], [2.8, 0.2, 1], [0, 3, 1], [0.2, 2.8, 1]];
  const y = [0, 0, 1, 1];
  const W = entrainerSoftmax(X, y, 2, { epochs: 200, lr: 0.3, l2: 0.001 });
  assert.equal(predireSoftmax(W, [3, 0, 1]).label, 0);
  assert.equal(predireSoftmax(W, [0, 3, 1]).label, 1);
  const p = predireSoftmax(W, [3, 0, 1]);
  assert.ok(p.probs[0] > 0.5);
});
