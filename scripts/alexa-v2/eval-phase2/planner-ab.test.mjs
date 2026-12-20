// Scoring contracts for the planner A/B: intent/subject/output vs gold, denominators kept.
// Gold subject/output are LISTS of acceptable refs (intentions.dev.json shape); a plan
// ref is right iff it is a member of the gold list (M1 fix: string-vs-array === was always false).
import assert from "node:assert/strict";
import test from "node:test";
import { noter, resumer } from "./planner-ab.mjs";

test("noter: plan conforme et exact sur les trois champs (gold en listes)", () => {
  const gold = { intent: ["patients"], subject: ["none"], output: ["count"] };
  const plan = { intent: "patients", subject: { ref: "none" }, output: "count" };
  const n = noter(plan, gold);
  assert.equal(n.schemaValid, true);
  assert.equal(n.intentOk, true);
  assert.equal(n.subjectOk, true);
  assert.equal(n.outputOk, true);
  assert.equal(n.subjectSet, false);
  assert.equal(n.subjectInvented, false);
});
test("noter: ref sujet dans la liste gold acceptée (plusieurs lectures)", () => {
  const gold = { intent: ["patient"], subject: ["page", "focus"], output: ["detail"] };
  const plan = { intent: "patient", subject: { ref: "focus" }, output: "detail" };
  const n = noter(plan, gold);
  assert.equal(n.subjectOk, true);
  assert.equal(n.subjectSet, true);
  assert.equal(n.subjectInvented, false);
});
test("noter: sujet nommé hors liste gold = inventé", () => {
  const gold = { intent: ["patient"], subject: ["focus"], output: ["list"] };
  const plan = { intent: "patients", subject: { ref: "named", name: "Quelqu'un" } };
  const n = noter(plan, gold);
  assert.equal(n.schemaValid, true);
  assert.equal(n.intentOk, false);
  assert.equal(n.subjectOk, false);
  assert.equal(n.subjectInvented, true);
  assert.equal(n.outputOk, false);
});
test("noter: plan null (clarify de replis) = schéma invalide, jamais un faux positif", () => {
  const n = noter(null, { intent: ["agenda"], subject: ["none"], output: ["list"] });
  assert.deepEqual(n, { schemaValid: false, intentOk: false, subjectOk: false, outputOk: false, subjectSet: false, subjectInvented: false });
});
test("resumer: dénominateurs explicites, médiane et sujets inventés comptés", () => {
  const rows = [
    { schemaValid: true, intentOk: true, subjectOk: true, outputOk: false, subjectInvented: false, ms: 100 },
    { schemaValid: true, intentOk: false, subjectOk: false, outputOk: true, subjectInvented: true, ms: 300 },
    { schemaValid: false, intentOk: false, subjectOk: false, outputOk: false, subjectInvented: false, ms: 200 },
  ];
  const r = resumer(rows);
  assert.equal(r.n, 3);
  assert.equal(r.schemaValid, 2);
  assert.equal(r.intentOk, 1);
  assert.equal(r.subjectInvented, 1);
  assert.equal(r.msMediane, 200);
});
